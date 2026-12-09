<?php
// backend/routes/rooms.php

/**
 * Computes room and A/C charges across all stay segments for an admission.
 */
function computeAdmissionStayTotals(PDO $db, int $admissionId): array {
    $stmt = $db->prepare("
        SELECT * FROM admission_room_stays
        WHERE admission_id = ?
        ORDER BY id ASC
    ");
    $stmt->execute([$admissionId]);
    $stays = $stmt->fetchAll();

    $now = time();
    $totalDays = 0;
    $totalRoomCharges = 0.0;
    $totalAcCharges = 0.0;

    foreach ($stays as &$st) {
        if ((int)$st['is_active'] === 1) {
            $days = max(1, (int)ceil(($now - strtotime($st['started_at'])) / 86400));
        } else {
            $days = max(1, (int)$st['days_stayed']);
        }
        $roomRate = (float)$st['room_rate'];
        $acRate = (float)$st['ac_rate'];
        $acDays = ($st['ac_days_override'] !== null && $st['ac_days_override'] !== '')
            ? max(0, min($days, (int)$st['ac_days_override']))
            : ($acRate > 0 ? $days : 0);

        $roomSub = $days * $roomRate;
        $acSub = $acDays * $acRate;

        $st['computed_days'] = $days;
        $st['computed_ac_days'] = $acDays;
        $st['room_charges'] = $roomSub;
        $st['ac_charges'] = $acSub;

        $totalDays += $days;
        $totalRoomCharges += $roomSub;
        $totalAcCharges += $acSub;
    }

    return [
        'stays' => $stays,
        'total_days' => $totalDays,
        'total_room_charges' => $totalRoomCharges,
        'total_ac_charges' => $totalAcCharges,
        'total_charges' => $totalRoomCharges + $totalAcCharges,
    ];
}

function handleRoomsRoutes(PDO $db, string $method, array $uriParts, ?string $queryString): void {
    if ($method === 'GET') {
        $stmt = $db->query("
            SELECT r.*,
                   a.id as admission_id, a.admitted_at, a.diagnosis, a.temp_consultant_name,
                   p.id as patient_id, p.mr_no, p.ipd_no, p.name as patient_name, p.surname as patient_surname, p.gender, p.phone,
                   COALESCE(NULLIF(a.temp_consultant_name, ''), NULLIF(p.temp_consultant_name, ''), d.name, '') as doctor_name
            FROM rooms r
            LEFT JOIN admissions a ON r.current_admission_id = a.id AND a.status = 'Active'
            LEFT JOIN patients p ON a.patient_id = p.id
            LEFT JOIN doctors d ON a.doctor_id = d.id
            ORDER BY r.ward_category ASC, r.room_number ASC
        ");
        $rooms = $stmt->fetchAll();

        foreach ($rooms as &$room) {
            if ($room['status'] === 'Occupied' && !empty($room['admission_id'])) {
                $totals = computeAdmissionStayTotals($db, (int)$room['admission_id']);
                $room['stays'] = $totals['stays'];
                $room['current_stay_days'] = $totals['total_days'];
                $room['accumulated_room_charges'] = $totals['total_charges'];
                $room['accumulated_base_room_charges'] = $totals['total_room_charges'];
                $room['accumulated_ac_charges'] = $totals['total_ac_charges'];
            } else {
                $room['stays'] = [];
                $room['current_stay_days'] = 0;
                $room['accumulated_room_charges'] = 0.0;
                $room['accumulated_base_room_charges'] = 0.0;
                $room['accumulated_ac_charges'] = 0.0;
            }
        }

        echo json_encode(['success' => true, 'rooms' => $rooms]);
        return;
    }

    if ($method === 'POST') {
        $sub = $uriParts[2] ?? '';
        $data = json_decode(file_get_contents('php://input'), true) ?? [];

        // Allot Room / Direct Admission: POST /api/rooms/admit or POST /api/admissions
        if ($sub === 'admit' || $sub === '') {
            $patientId = (int)($data['patient_id'] ?? 0);
            $doctorId = !empty($data['doctor_id']) ? (int)$data['doctor_id'] : 1;
            $tempConsultantName = trim($data['temp_consultant_name'] ?? '');
            $roomId = (int)($data['room_id'] ?? 0);
            $diagnosis = trim($data['diagnosis'] ?? 'Inpatient Medical Care');
            $inpatientPrescriptions = trim($data['inpatient_prescriptions'] ?? '');
            $notes = trim($data['notes'] ?? '');

            if (!$patientId || !$roomId) {
                http_response_code(400);
                echo json_encode(['error' => 'patient_id and room_id are required']);
                return;
            }

            $rStmt = $db->prepare("SELECT * FROM rooms WHERE id = ?");
            $rStmt->execute([$roomId]);
            $roomRow = $rStmt->fetch();
            if (!$roomRow || $roomRow['status'] !== 'Available') {
                $cur = $roomRow ? $roomRow['status'] : 'Unknown';
                http_response_code(400);
                echo json_encode(['error' => "Room is currently {$cur} and cannot be allotted"]);
                return;
            }

            $stmt = $db->prepare("
                INSERT INTO admissions (patient_id, doctor_id, room_id, diagnosis, temp_consultant_name, inpatient_prescriptions, total_days, status, notes)
                VALUES (?, ?, ?, ?, ?, ?, 1, 'Active', ?)
            ");
            $stmt->execute([$patientId, $doctorId, $roomId, $diagnosis, $tempConsultantName, $inpatientPrescriptions, $notes]);
            $admissionId = (int)$db->lastInsertId();

            $effAcRate = ((int)$roomRow['ac_working'] === 1) ? (float)$roomRow['ac_rate'] : 0.0;
            $db->prepare("
                INSERT INTO admission_room_stays (admission_id, room_id, room_number, ward_category, room_rate, ac_rate, is_active)
                VALUES (?, ?, ?, ?, ?, ?, 1)
            ")->execute([
                $admissionId,
                $roomId,
                $roomRow['room_number'],
                $roomRow['ward_category'],
                (float)$roomRow['room_rate'],
                $effAcRate,
            ]);

            $db->prepare("UPDATE rooms SET status = 'Occupied', current_admission_id = ? WHERE id = ?")->execute([$admissionId, $roomId]);
            $db->prepare("UPDATE patients SET current_room_no = ?, patient_status = 'Admitted' WHERE id = ?")->execute([$roomRow['room_number'], $patientId]);

            echo json_encode([
                'success' => true,
                'message' => 'Patient successfully admitted and room allotted',
                'admission_id' => $admissionId
            ]);
            return;
        }

        // Room Transfer with Stay Segment History: POST /api/rooms/transfer
        if ($sub === 'transfer') {
            $admissionId = (int)($data['admission_id'] ?? 0);
            $newRoomId = (int)($data['new_room_id'] ?? 0);

            if (!$admissionId || !$newRoomId) {
                http_response_code(400);
                echo json_encode(['error' => 'admission_id and new_room_id are required']);
                return;
            }

            $rStmt = $db->prepare("SELECT * FROM rooms WHERE id = ?");
            $rStmt->execute([$newRoomId]);
            $newRoom = $rStmt->fetch();
            if (!$newRoom || $newRoom['status'] !== 'Available') {
                http_response_code(400);
                echo json_encode(['error' => 'Selected room is not available for transfer']);
                return;
            }

            $admStmt = $db->prepare("SELECT room_id, patient_id FROM admissions WHERE id = ?");
            $admStmt->execute([$admissionId]);
            $adm = $admStmt->fetch();
            if (!$adm) {
                http_response_code(404);
                echo json_encode(['error' => 'Admission not found']);
                return;
            }
            $oldRoomId = (int)$adm['room_id'];

            // Close current active stay segment and freeze its days
            $actStmt = $db->prepare("SELECT * FROM admission_room_stays WHERE admission_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1");
            $actStmt->execute([$admissionId]);
            $activeStay = $actStmt->fetch();
            if ($activeStay) {
                $days = max(1, (int)ceil((time() - strtotime($activeStay['started_at'])) / 86400));
                $db->prepare("
                    UPDATE admission_room_stays
                    SET ended_at = datetime('now'), days_stayed = ?, is_active = 0
                    WHERE id = ?
                ")->execute([$days, (int)$activeStay['id']]);
            }

            // Free old room to Cleaning
            if ($oldRoomId) {
                $db->prepare("UPDATE rooms SET status = 'Cleaning', current_admission_id = NULL WHERE id = ?")->execute([$oldRoomId]);
            }

            // Assign new room and open new stay segment
            $db->prepare("UPDATE admissions SET room_id = ? WHERE id = ?")->execute([$newRoomId, $admissionId]);
            $db->prepare("UPDATE rooms SET status = 'Occupied', current_admission_id = ? WHERE id = ?")->execute([$admissionId, $newRoomId]);
            $db->prepare("UPDATE patients SET current_room_no = ? WHERE id = ?")->execute([$newRoom['room_number'], (int)$adm['patient_id']]);

            $effAcRate = ((int)$newRoom['ac_working'] === 1) ? (float)$newRoom['ac_rate'] : 0.0;
            $db->prepare("
                INSERT INTO admission_room_stays (admission_id, room_id, room_number, ward_category, room_rate, ac_rate, is_active)
                VALUES (?, ?, ?, ?, ?, ?, 1)
            ")->execute([
                $admissionId,
                $newRoomId,
                $newRoom['room_number'],
                $newRoom['ward_category'],
                (float)$newRoom['room_rate'],
                $effAcRate,
            ]);

            echo json_encode([
                'success' => true,
                'message' => "Patient transferred to {$newRoom['room_number']} (previous room stay frozen for billing). Old room set to Cleaning."
            ]);
            return;
        }

        // Adjust A/C Working Status or A/C Days Override: POST /api/rooms/adjust-ac
        if ($sub === 'adjust-ac') {
            $roomId = !empty($data['room_id']) ? (int)$data['room_id'] : 0;
            $admissionId = !empty($data['admission_id']) ? (int)$data['admission_id'] : 0;
            $acWorking = isset($data['ac_working']) ? ((int)$data['ac_working'] ? 1 : 0) : null;
            $acDaysOverride = (isset($data['ac_days_override']) && $data['ac_days_override'] !== '')
                ? max(0, (int)$data['ac_days_override'])
                : null;
            $reason = trim($data['ac_adjustment_reason'] ?? '');

            if ($roomId && $acWorking !== null) {
                $rStmt = $db->prepare("SELECT room_rate, ac_rate FROM rooms WHERE id = ?");
                $rStmt->execute([$roomId]);
                $rInfo = $rStmt->fetch();
                if ($rInfo) {
                    $effTotal = (float)$rInfo['room_rate'] + ($acWorking ? (float)$rInfo['ac_rate'] : 0.0);
                    $db->prepare("UPDATE rooms SET ac_working = ?, daily_rate = ? WHERE id = ?")->execute([$acWorking, $effTotal, $roomId]);
                }
            }

            if ($admissionId) {
                $stStmt = $db->prepare("SELECT id, ac_rate FROM admission_room_stays WHERE admission_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1");
                $stStmt->execute([$admissionId]);
                $stay = $stStmt->fetch();
                if ($stay) {
                    $newAcRate = ($acWorking === 0 && $acDaysOverride === null) ? 0.0 : (float)$stay['ac_rate'];
                    if ($acWorking === 1 && $newAcRate == 0.0 && $roomId) {
                        $rr = $db->prepare("SELECT ac_rate FROM rooms WHERE id = ?");
                        $rr->execute([$roomId]);
                        $newAcRate = (float)$rr->fetchColumn();
                    }
                    $db->prepare("
                        UPDATE admission_room_stays
                        SET ac_rate = ?, ac_days_override = ?, ac_adjustment_reason = ?
                        WHERE id = ?
                    ")->execute([$newAcRate, $acDaysOverride, $reason, (int)$stay['id']]);
                }
            }

            echo json_encode([
                'success' => true,
                'message' => 'A/C billing adjustment saved' . ($reason !== '' ? " ({$reason})" : '') . '.'
            ]);
            return;
        }

        // Discharge Patient (Multi-room + Separate A/C line items): POST /api/rooms/discharge
        if ($sub === 'discharge') {
            $admissionId = (int)($data['admission_id'] ?? 0);
            if (!$admissionId) {
                http_response_code(400);
                echo json_encode(['error' => 'admission_id is required']);
                return;
            }

            $stmt = $db->prepare("
                SELECT a.*, r.id as room_id, r.room_number, r.daily_rate, p.mr_no, p.ipd_no, p.name as patient_name
                FROM admissions a
                JOIN rooms r ON a.room_id = r.id
                JOIN patients p ON a.patient_id = p.id
                WHERE a.id = ?
            ");
            $stmt->execute([$admissionId]);
            $adm = $stmt->fetch();
            if (!$adm) {
                http_response_code(404);
                echo json_encode(['error' => 'Admission record not found']);
                return;
            }

            // Freeze current active stay segment
            $actStmt = $db->prepare("SELECT * FROM admission_room_stays WHERE admission_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1");
            $actStmt->execute([$admissionId]);
            $activeStay = $actStmt->fetch();
            if ($activeStay) {
                $segDays = max(1, (int)ceil((time() - strtotime($activeStay['started_at'])) / 86400));
                $db->prepare("
                    UPDATE admission_room_stays
                    SET ended_at = datetime('now'), days_stayed = ?, is_active = 0
                    WHERE id = ?
                ")->execute([$segDays, (int)$activeStay['id']]);
            }

            $totals = computeAdmissionStayTotals($db, $admissionId);
            $stayDays = max(1, $totals['total_days']);
            $roomCharges = $totals['total_charges'];

            // 1. Mark Admission Discharged & update Patient status
            $db->prepare("
                UPDATE admissions
                SET status = 'Discharged', discharged_at = datetime('now'), total_days = ?
                WHERE id = ?
            ")->execute([$stayDays, $admissionId]);

            $db->prepare("UPDATE patients SET patient_status = 'Discharged', current_room_no = '' WHERE id = ?")->execute([(int)$adm['patient_id']]);

            // 2. Free Room and set to Cleaning
            $db->prepare("UPDATE rooms SET status = 'Cleaning', current_admission_id = NULL WHERE id = ?")->execute([(int)$adm['room_id']]);

            // 3. Generate itemized invoice separating ROOM CHARGES & A/C CHARGES across stay segments
            $year = date('Y');
            $invNo = sprintf("INV-%s-%04d", $year, rand(1000, 9999));
            $invStmt = $db->prepare("
                INSERT INTO invoices (invoice_no, patient_id, admission_id, room_label, subtotal, discount, tax, total_amount, paid_amount, payment_status, notes)
                VALUES (?, ?, ?, ?, ?, 0.00, 0.00, ?, 0.00, 'Unpaid', ?)
            ");
            $invStmt->execute([
                $invNo, $adm['patient_id'], $admissionId, $adm['room_number'],
                $roomCharges, $roomCharges,
                "Inpatient Stay ({$stayDays} day(s) across " . count($totals['stays']) . " room segment(s))"
            ]);
            $invoiceId = (int)$db->lastInsertId();

            $itemStmt = $db->prepare("
                INSERT INTO invoice_items (invoice_id, item_type, item_description, unit_price, quantity, total_price, reference_id, sort_order)
                VALUES (?, 'Room', ?, ?, ?, ?, ?, ?)
            ");

            $sort = 1;
            foreach ($totals['stays'] as $st) {
                $itemStmt->execute([
                    $invoiceId,
                    "ROOM CHARGES ({$st['room_number']} - {$st['ward_category']})",
                    (float)$st['room_rate'],
                    (int)$st['computed_days'],
                    (float)$st['room_charges'],
                    $admissionId,
                    $sort++
                ]);
                if ((float)$st['ac_rate'] > 0 && (int)$st['computed_ac_days'] > 0) {
                    $acLabel = "A/C CHARGES ({$st['room_number']})";
                    if (!empty($st['ac_adjustment_reason'])) {
                        $acLabel .= " [{$st['ac_adjustment_reason']}]";
                    }
                    $itemStmt->execute([
                        $invoiceId,
                        $acLabel,
                        (float)$st['ac_rate'],
                        (int)$st['computed_ac_days'],
                        (float)$st['ac_charges'],
                        $admissionId,
                        $sort++
                    ]);
                }
            }

            echo json_encode([
                'success' => true,
                'message' => "Patient {$adm['patient_name']} discharged after {$stayDays} day(s). Room {$adm['room_number']} set to Cleaning. Bill #{$invNo} generated (Rs. " . number_format($roomCharges, 0) . ").",
                'stay_days' => $stayDays,
                'room_charges' => $roomCharges,
                'invoice_no' => $invNo,
                'invoice_id' => $invoiceId,
            ]);
            return;
        }

        // Room Status Update (e.g., Cleaning -> Available): POST /api/rooms/status
        if ($sub === 'status') {
            $roomId = (int)($data['room_id'] ?? 0);
            $newStatus = trim($data['status'] ?? 'Available');

            if (!$roomId || !in_array($newStatus, ['Available', 'Occupied', 'Cleaning'], true)) {
                http_response_code(400);
                echo json_encode(['error' => 'Invalid room_id or status']);
                return;
            }

            $db->prepare("UPDATE rooms SET status = ? WHERE id = ?")->execute([$newStatus, $roomId]);

            echo json_encode(['success' => true, 'message' => "Room status updated to {$newStatus}"]);
            return;
        }
    }

    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
}
