<?php
// backend/routes/patients.php

function handlePatientsRoutes(PDO $db, string $method, array $uriParts, ?string $queryString): void {
    if ($method === 'GET') {
        // GET /api/patients/:id
        if (isset($uriParts[2]) && is_numeric($uriParts[2])) {
            $patientId = (int)$uriParts[2];
            $stmt = $db->prepare("
                SELECT p.*,
                       d.name as consultant_name,
                       r.room_number as active_room_no,
                       COALESCE(NULLIF(p.temp_consultant_name, ''), d.name, '') as display_consultant,
                       COALESCE(NULLIF(r.room_number, ''), p.current_room_no, '') as display_room
                FROM patients p
                LEFT JOIN doctors d ON p.consultant_id = d.id
                LEFT JOIN admissions a ON a.patient_id = p.id AND a.status = 'Active'
                LEFT JOIN rooms r ON a.room_id = r.id
                WHERE p.id = ?
            ");
            $stmt->execute([$patientId]);
            $patient = $stmt->fetch();
            if (!$patient) {
                http_response_code(404);
                echo json_encode(['error' => 'Patient not found']);
                return;
            }

            // Consultations & Prescriptions
            $stmt = $db->prepare("
                SELECT c.*, d.name as doctor_name, d.specialty
                FROM consultations c
                JOIN doctors d ON c.doctor_id = d.id
                WHERE c.patient_id = ?
                ORDER BY c.created_at DESC
            ");
            $stmt->execute([$patientId]);
            $consultations = $stmt->fetchAll();

            foreach ($consultations as &$c) {
                $pStmt = $db->prepare("SELECT * FROM prescriptions WHERE consultation_id = ?");
                $pStmt->execute([$c['id']]);
                $c['prescriptions'] = $pStmt->fetchAll();

                $c['vitals'] = json_decode($c['vitals'] ?? '{}', true);
            }

            // Lab Orders & R2 Reports
            $stmt = $db->prepare("
                SELECT lo.*, lc.test_name, lc.category, lc.fee, lc.normal_range, lc.unit, d.name as doctor_name
                FROM lab_orders lo
                JOIN lab_catalog lc ON lo.test_catalog_id = lc.id
                LEFT JOIN doctors d ON lo.doctor_id = d.id
                WHERE lo.patient_id = ?
                ORDER BY lo.created_at DESC
            ");
            $stmt->execute([$patientId]);
            $labOrders = $stmt->fetchAll();

            // Admissions
            $stmt = $db->prepare("
                SELECT a.*, r.room_number, r.ward_category, r.daily_rate, d.name as doctor_name
                FROM admissions a
                LEFT JOIN rooms r ON a.room_id = r.id
                LEFT JOIN doctors d ON a.doctor_id = d.id
                WHERE a.patient_id = ?
                ORDER BY a.admitted_at DESC
            ");
            $stmt->execute([$patientId]);
            $admissions = $stmt->fetchAll();

            // Invoices & Ledger
            $stmt = $db->prepare("
                SELECT * FROM invoices
                WHERE patient_id = ?
                ORDER BY created_at DESC
            ");
            $stmt->execute([$patientId]);
            $invoices = $stmt->fetchAll();

            foreach ($invoices as &$inv) {
                $itStmt = $db->prepare("SELECT * FROM invoice_items WHERE invoice_id = ?");
                $itStmt->execute([$inv['id']]);
                $inv['items'] = $itStmt->fetchAll();
            }

            // Appointments
            $stmt = $db->prepare("
                SELECT a.*, d.name as doctor_name, d.specialty
                FROM appointments a
                JOIN doctors d ON a.doctor_id = d.id
                WHERE a.patient_id = ?
                ORDER BY a.created_at DESC
            ");
            $stmt->execute([$patientId]);
            $appointments = $stmt->fetchAll();

            echo json_encode([
                'success' => true,
                'patient' => $patient,
                'consultations' => $consultations,
                'lab_orders' => $labOrders,
                'admissions' => $admissions,
                'invoices' => $invoices,
                'appointments' => $appointments
            ]);
            return;
        }

        // GET /api/patients?q=search_term&type=...&category=...
        parse_str($queryString ?? '', $queryParams);
        $search = trim($queryParams['q'] ?? '');
        $patientType = trim($queryParams['type'] ?? '');
        $category = trim($queryParams['category'] ?? '');

        $where = [];
        $params = [];

        if ($search !== '') {
            $term = "%{$search}%";
            $digitsOnly = preg_replace('/[^0-9]/', '', $search);
            if ($digitsOnly !== '') {
                $digitTerm = "%{$digitsOnly}%";
                $where[] = "(p.mr_no LIKE ? OR p.ipd_no LIKE ? OR p.name LIKE ? OR p.surname LIKE ? OR p.guardian_name LIKE ? OR p.phone LIKE ? OR p.cnic LIKE ? OR REPLACE(p.cnic, '-', '') LIKE ? OR REPLACE(p.phone, '-', '') LIKE ?)";
                array_push($params, $term, $term, $term, $term, $term, $term, $term, $digitTerm, $digitTerm);
            } else {
                $where[] = "(p.mr_no LIKE ? OR p.ipd_no LIKE ? OR p.name LIKE ? OR p.surname LIKE ? OR p.guardian_name LIKE ? OR p.phone LIKE ? OR p.cnic LIKE ?)";
                array_push($params, $term, $term, $term, $term, $term, $term, $term);
            }
        }

        if ($patientType !== '' && $patientType !== 'All') {
            $where[] = "p.patient_type = ?";
            $params[] = $patientType;
        }

        if ($category !== '' && $category !== 'All') {
            $where[] = "p.category = ?";
            $params[] = $category;
        }

        $whereSql = !empty($where) ? ('WHERE ' . implode(' AND ', $where)) : '';

        $sql = "
            SELECT p.*,
                   d.name as consultant_name,
                   r.room_number as active_room_no,
                   a.id as active_admission_id,
                   COALESCE(NULLIF(p.temp_consultant_name, ''), d.name, '') as display_consultant,
                   COALESCE(NULLIF(r.room_number, ''), p.current_room_no, '') as display_room
            FROM patients p
            LEFT JOIN doctors d ON p.consultant_id = d.id
            LEFT JOIN admissions a ON a.patient_id = p.id AND a.status = 'Active'
            LEFT JOIN rooms r ON a.room_id = r.id
            {$whereSql}
            ORDER BY p.id DESC LIMIT 100
        ";

        $stmt = $db->prepare($sql);
        $stmt->execute($params);
        $patients = $stmt->fetchAll();
        echo json_encode(['success' => true, 'patients' => $patients]);
        return;
    }

    if ($method === 'POST') {
        $sub = $uriParts[2] ?? '';

        // POST /api/patients/update - quick update status, consultant, CNIC, phone, category
        if ($sub === 'update') {
            $data = json_decode(file_get_contents('php://input'), true) ?? [];
            $patientId = (int)($data['id'] ?? 0);
            if (!$patientId) {
                http_response_code(400);
                echo json_encode(['error' => 'Patient id is required']);
                return;
            }
            $stmt = $db->prepare("
                UPDATE patients
                SET prefix = COALESCE(?, prefix),
                    name = COALESCE(?, name),
                    surname = COALESCE(?, surname),
                    relation_type = COALESCE(?, relation_type),
                    guardian_name = COALESCE(?, guardian_name),
                    cnic = COALESCE(?, cnic),
                    phone = COALESCE(?, phone),
                    gender = COALESCE(?, gender),
                    dob = COALESCE(?, dob),
                    address = COALESCE(?, address),
                    blood_group = COALESCE(?, blood_group),
                    patient_type = COALESCE(?, patient_type),
                    category = COALESCE(?, category),
                    panel_name = COALESCE(?, panel_name),
                    panel_ref_no = COALESCE(?, panel_ref_no),
                    consultant_id = ?,
                    temp_consultant_name = COALESCE(?, temp_consultant_name),
                    patient_status = COALESCE(?, patient_status)
                WHERE id = ?
            ");
            $stmt->execute([
                $data['prefix'] ?? null,
                $data['name'] ?? null,
                $data['surname'] ?? null,
                $data['relation_type'] ?? null,
                $data['guardian_name'] ?? null,
                $data['cnic'] ?? null,
                $data['phone'] ?? null,
                $data['gender'] ?? null,
                $data['dob'] ?? null,
                $data['address'] ?? null,
                $data['blood_group'] ?? null,
                $data['patient_type'] ?? null,
                $data['category'] ?? null,
                $data['panel_name'] ?? null,
                $data['panel_ref_no'] ?? null,
                !empty($data['consultant_id']) ? (int)$data['consultant_id'] : null,
                $data['temp_consultant_name'] ?? null,
                $data['patient_status'] ?? null,
                $patientId,
            ]);
            echo json_encode(['success' => true, 'message' => 'Patient record updated']);
            return;
        }

        // Register new patient with sequential MR No (+ IPD No when IPD/Package)
        $data = json_decode(file_get_contents('php://input'), true) ?? [];

        $prefix = trim($data['prefix'] ?? 'Mr.');
        $name = trim($data['name'] ?? '');
        $surname = trim($data['surname'] ?? '');
        $relationType = trim($data['relation_type'] ?? 'S/o');
        $guardianName = trim($data['guardian_name'] ?? '');
        $cnic = trim($data['cnic'] ?? '');
        $gender = trim($data['gender'] ?? 'Male');
        $dob = trim($data['dob'] ?? date('Y-m-d'));
        $phone = trim($data['phone'] ?? '');
        $email = trim($data['email'] ?? '');
        $address = trim($data['address'] ?? '');
        $bloodGroup = trim($data['blood_group'] ?? 'Unknown');
        $emergencyContact = trim($data['emergency_contact'] ?? '');

        $patientType = trim($data['patient_type'] ?? 'OPD');
        $category = trim($data['category'] ?? 'Self-Pay');
        $panelName = ($category === 'Panel') ? trim($data['panel_name'] ?? '') : '';
        $panelRefNo = ($category === 'Panel') ? trim($data['panel_ref_no'] ?? '') : '';
        $consultantId = !empty($data['consultant_id']) ? (int)$data['consultant_id'] : null;
        $tempConsultantName = trim($data['temp_consultant_name'] ?? '');
        $roomId = !empty($data['room_id']) ? (int)$data['room_id'] : null;
        $diagnosis = trim($data['diagnosis'] ?? 'Admission / Clinical Evaluation');
        $advanceAmount = max(0.0, (float)($data['advance_amount'] ?? 0));
        $paymentMethod = trim($data['payment_method'] ?? 'Cash');
        $shiftSessionId = !empty($data['shift_session_id']) ? (int)$data['shift_session_id'] : null;
        $collectedBy = !empty($data['collected_by']) ? (int)$data['collected_by'] : null;

        if ($name === '' || $phone === '') {
            http_response_code(400);
            echo json_encode(['error' => 'Patient name and phone are required']);
            return;
        }

        if (!$consultantId && $tempConsultantName === '') {
            http_response_code(400);
            echo json_encode(['error' => 'Consultant name is required (select a consultant or enter a temporary doctor name)']);
            return;
        }

        // Enforce Active Shift for receptionists; Admin supervisors may register without opening a shift
        $isAdmin = function_exists('isAdminUser') && isAdminUser($db, $collectedBy);
        $openShift = function_exists('requireActiveOpenShift')
            ? requireActiveOpenShift($db, $shiftSessionId, $collectedBy)
            : null;
        if (!$openShift && !$isAdmin) {
            http_response_code(403);
            echo json_encode(['error' => 'Active shift required: Please start your shift and open the cash drawer before registering a patient.']);
            return;
        }
        if ($openShift) {
            $shiftSessionId = (int)$openShift['id'];
            if (!$collectedBy) {
                $collectedBy = (int)$openShift['user_id'];
            }
        }

        // Sequential MR No generator: MR-YYYY-XXXX
        $year = date('Y');
        $stmt = $db->prepare("SELECT mr_no FROM patients WHERE mr_no LIKE ? ORDER BY id DESC LIMIT 1");
        $stmt->execute(["MR-{$year}-%"]);
        $lastMr = $stmt->fetchColumn();
        $nextSeq = ($lastMr && preg_match("/MR-{$year}-(\\d+)/", $lastMr, $matches)) ? ((int)$matches[1] + 1) : 1;
        $mrNo = sprintf("MR-%s-%04d", $year, $nextSeq);

        // Sequential IPD No for IPD / Package Patient
        $ipdNo = trim($data['ipd_no'] ?? '');
        if ($ipdNo === '' && in_array($patientType, ['IPD', 'Package Patient'], true)) {
            $iStmt = $db->prepare("SELECT ipd_no FROM patients WHERE ipd_no LIKE ? ORDER BY id DESC LIMIT 1");
            $iStmt->execute(["IPD-{$year}-%"]);
            $lastIpd = $iStmt->fetchColumn();
            $nextIpdSeq = ($lastIpd && preg_match("/IPD-{$year}-(\\d+)/", $lastIpd, $m)) ? ((int)$m[1] + 1) : 1;
            $ipdNo = sprintf("IPD-%s-%04d", $year, $nextIpdSeq);
        }
        $ipdNoVal = $ipdNo !== '' ? $ipdNo : null;

        $patientStatus = $roomId ? 'Admitted' : ($patientType === 'EPD' ? 'Emergency' : ($patientType === 'Package Patient' ? 'Package Active' : 'Registered'));
        $roomNumberText = '';
        if ($roomId) {
            $rChk = $db->prepare("SELECT room_number, status FROM rooms WHERE id = ?");
            $rChk->execute([$roomId]);
            $rRow = $rChk->fetch();
            if (!$rRow || $rRow['status'] !== 'Available') {
                http_response_code(400);
                echo json_encode(['error' => 'Selected room is not available']);
                return;
            }
            $roomNumberText = $rRow['room_number'];
        }

        $stmt = $db->prepare("
            INSERT INTO patients (
                mr_no, ipd_no, patient_type, prefix, name, surname, relation_type, guardian_name,
                cnic, gender, dob, phone, email, address, blood_group, emergency_contact,
                category, panel_name, panel_ref_no, consultant_id, temp_consultant_name,
                current_room_no, patient_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $stmt->execute([
            $mrNo, $ipdNoVal, $patientType, $prefix, $name, $surname, $relationType, $guardianName,
            $cnic, $gender, $dob, $phone, $email, $address, $bloodGroup, $emergencyContact,
            $category, $panelName, $panelRefNo, $consultantId, $tempConsultantName,
            $roomNumberText, $patientStatus
        ]);
        $newId = (int)$db->lastInsertId();

        // Optional Room Admission for IPD / Package Patient
        if ($roomId) {
            $admDocId = $consultantId ?: 1;
            $admStmt = $db->prepare("
                INSERT INTO admissions (patient_id, doctor_id, room_id, diagnosis, temp_consultant_name, total_days, status, notes)
                VALUES (?, ?, ?, ?, ?, 1, 'Active', ?)
            ");
            $admStmt->execute([
                $newId, $admDocId, $roomId, $diagnosis, $tempConsultantName,
                "Registered at Reception ({$patientType})"
            ]);
            $admId = (int)$db->lastInsertId();
            $db->prepare("UPDATE rooms SET status = 'Occupied', current_admission_id = ? WHERE id = ?")->execute([$admId, $roomId]);

            $rmStmt = $db->prepare("SELECT room_number, ward_category, room_rate, ac_rate, ac_working FROM rooms WHERE id = ?");
            $rmStmt->execute([$roomId]);
            $rmInfo = $rmStmt->fetch();
            if ($rmInfo) {
                $effAc = ((int)$rmInfo['ac_working'] === 1) ? (float)$rmInfo['ac_rate'] : 0.0;
                $db->prepare("
                    INSERT INTO admission_room_stays (admission_id, room_id, room_number, ward_category, room_rate, ac_rate, is_active)
                    VALUES (?, ?, ?, ?, ?, ?, 1)
                ")->execute([$admId, $roomId, $rmInfo['room_number'], $rmInfo['ward_category'], (float)$rmInfo['room_rate'], $effAc]);
            }
        }

        // Optional Initial Advance / Registration Fee into Shift Drawer
        if ($advanceAmount > 0) {
            $invNo = sprintf("ADV-%s-%04d", $year, rand(1000, 9999));
            $invStmt = $db->prepare("
                INSERT INTO invoices (
                    invoice_no, patient_id, subtotal, discount, tax, total_amount,
                    paid_amount, payment_status, payment_method, notes, shift_session_id, collected_by
                ) VALUES (?, ?, ?, 0, 0, ?, ?, 'Paid', ?, ?, ?, ?)
            ");
            $invStmt->execute([
                $invNo, $newId, $advanceAmount, $advanceAmount, $advanceAmount,
                $paymentMethod, "Advance payment on {$patientType} registration",
                $shiftSessionId, $collectedBy
            ]);
            $invId = (int)$db->lastInsertId();

            $db->prepare("
                INSERT INTO invoice_items (invoice_id, item_type, item_description, unit_price, quantity, total_price)
                VALUES (?, 'Other', ?, ?, 1, ?)
            ")->execute([$invId, "Advance Deposit ({$patientType})", $advanceAmount, $advanceAmount]);

            if (function_exists('recordCashLedgerEntry')) {
                recordCashLedgerEntry(
                    $db,
                    $shiftSessionId,
                    $collectedBy,
                    $newId,
                    $invId,
                    'Advance',
                    'IN',
                    $advanceAmount,
                    $paymentMethod,
                    "Advance deposit on {$patientType} registration — {$prefix} {$name} {$surname}",
                    $invNo
                );
            }
        }

        $stmt = $db->prepare("
            SELECT p.*, d.name as consultant_name,
                   COALESCE(NULLIF(p.temp_consultant_name, ''), d.name, '') as display_consultant,
                   p.current_room_no as display_room
            FROM patients p
            LEFT JOIN doctors d ON p.consultant_id = d.id
            WHERE p.id = ?
        ");
        $stmt->execute([$newId]);
        $patient = $stmt->fetch();

        http_response_code(201);
        echo json_encode([
            'success' => true,
            'patient' => $patient,
            'mr_no' => $mrNo,
            'ipd_no' => $ipdNoVal
        ]);
        return;
    }

    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
}
