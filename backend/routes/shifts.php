<?php
// backend/routes/shifts.php

/**
 * Helper to compute live drawer totals for a shift session from cash_ledger.
 */
function computeShiftDrawerMetrics(PDO $db, int $shiftId, float $openingCash): array {
    $stmt = $db->prepare("
        SELECT entry_type, direction, payment_method, COALESCE(SUM(amount), 0) as total
        FROM cash_ledger
        WHERE shift_session_id = ?
        GROUP BY entry_type, direction, payment_method
    ");
    $stmt->execute([$shiftId]);
    $rows = $stmt->fetchAll();

    $cashIn = 0.0;
    $cashOut = 0.0;
    $advancesCash = 0.0;
    $nonCashIn = 0.0;

    foreach ($rows as $row) {
        $amt = (float)$row['total'];
        $method = strtolower(trim($row['payment_method'] ?? 'Cash'));
        $isCash = str_contains($method, 'cash');

        if ($row['direction'] === 'IN') {
            if ($isCash) {
                $cashIn += $amt;
                if ($row['entry_type'] === 'Advance') {
                    $advancesCash += $amt;
                }
            } else {
                $nonCashIn += $amt;
            }
        } else {
            if ($isCash) {
                $cashOut += $amt;
            }
        }
    }

    return [
        'cash_in' => $cashIn,
        'advances_cash' => $advancesCash,
        'cash_out' => $cashOut,
        'non_cash_in' => $nonCashIn,
        'expected_cash' => $openingCash + $cashIn - $cashOut,
    ];
}

/**
 * Helper to find currently open shift for a user (or latest open shift).
 */
function findOpenShiftForUser(PDO $db, ?int $userId): ?array {
    if ($userId) {
        $stmt = $db->prepare("SELECT * FROM shift_sessions WHERE user_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1");
        $stmt->execute([$userId]);
        $row = $stmt->fetch();
        if ($row) return $row;
    }
    return null;
}

/**
 * Ensures an open shift session exists (by explicit shift_session_id or user_id).
 */
function requireActiveOpenShift(PDO $db, ?int $shiftSessionId, ?int $userId): ?array {
    if ($shiftSessionId) {
        $stmt = $db->prepare("SELECT * FROM shift_sessions WHERE id = ? AND status = 'Open' LIMIT 1");
        $stmt->execute([$shiftSessionId]);
        $row = $stmt->fetch();
        if ($row) return $row;
    }
    if ($userId) {
        return findOpenShiftForUser($db, $userId);
    }
    return null;
}

/**
 * Checks whether the given user_id belongs to an Active Admin supervisor.
 */
function isAdminUser(PDO $db, ?int $userId): bool {
    if (!$userId) return false;
    $stmt = $db->prepare("SELECT role FROM users WHERE id = ? AND status = 'Active' LIMIT 1");
    $stmt->execute([$userId]);
    return ($stmt->fetchColumn() === 'Admin');
}

/**
 * Helper to append an entry to the immutable shift cash ledger.
 */
function recordCashLedgerEntry(
    PDO $db,
    ?int $shiftSessionId,
    ?int $userId,
    ?int $patientId,
    ?int $invoiceId,
    string $entryType,
    string $direction,
    float $amount,
    string $paymentMethod,
    string $description,
    string $referenceNo = ''
): void {
    if ($amount <= 0) return;

    if (!$shiftSessionId && $userId) {
        $openShift = findOpenShiftForUser($db, $userId);
        if ($openShift) {
            $shiftSessionId = (int)$openShift['id'];
        }
    }

    $stmt = $db->prepare("
        INSERT INTO cash_ledger (
            shift_session_id, user_id, patient_id, invoice_id,
            entry_type, direction, amount, payment_method, reference_no, description
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ");
    $stmt->execute([
        $shiftSessionId,
        $userId,
        $patientId,
        $invoiceId,
        $entryType,
        $direction,
        $amount,
        $paymentMethod,
        $referenceNo,
        $description,
    ]);
}

function handleShiftsRoutes(PDO $db, string $method, array $uriParts, ?string $queryString): void {
    $sub = $uriParts[2] ?? '';
    parse_str($queryString ?? '', $queryParams);

    if ($method === 'GET') {
        // GET /api/shifts/schedules - custom 12-hour shift timings
        if ($sub === 'schedules') {
            $rows = $db->query("
                SELECT id, shift_name, start_time, end_time, is_active, updated_at
                FROM shift_schedules
                WHERE is_active = 1
                ORDER BY id ASC
            ")->fetchAll();
            foreach ($rows as &$r) {
                $r['label'] = "{$r['shift_name']} ({$r['start_time']} - {$r['end_time']})";
            }
            echo json_encode(['success' => true, 'schedules' => $rows]);
            return;
        }

        // GET /api/shifts/staff - active staff list for Shift Handover selection
        if ($sub === 'staff') {
            $rows = $db->query("
                SELECT id, username, full_name, role, shift
                FROM users
                WHERE status = 'Active'
                ORDER BY role ASC, full_name ASC
            ")->fetchAll();
            echo json_encode(['success' => true, 'staff' => $rows]);
            return;
        }

        // GET /api/shifts/active?user_id=...
        if ($sub === 'active') {
            $userId = isset($queryParams['user_id']) ? (int)$queryParams['user_id'] : 0;

            if ($userId > 0) {
                $stmt = $db->prepare("
                    SELECT s.*, u.full_name, u.username, u.role
                    FROM shift_sessions s
                    JOIN users u ON s.user_id = u.id
                    WHERE s.user_id = ? AND s.status = 'Open'
                    ORDER BY s.id DESC LIMIT 1
                ");
                $stmt->execute([$userId]);
            } else {
                $stmt = $db->query("
                    SELECT s.*, u.full_name, u.username, u.role
                    FROM shift_sessions s
                    JOIN users u ON s.user_id = u.id
                    WHERE s.status = 'Open'
                    ORDER BY s.id DESC LIMIT 1
                ");
            }
            $activeShift = $stmt->fetch() ?: null;

            $transactions = [];
            if ($activeShift) {
                $metrics = computeShiftDrawerMetrics($db, (int)$activeShift['id'], (float)$activeShift['opening_cash']);
                $activeShift = array_merge($activeShift, $metrics);

                $txStmt = $db->prepare("
                    SELECT cl.*, p.mr_no, p.ipd_no, p.name as patient_name, u.full_name as staff_name
                    FROM cash_ledger cl
                    LEFT JOIN patients p ON cl.patient_id = p.id
                    LEFT JOIN users u ON cl.user_id = u.id
                    WHERE cl.shift_session_id = ?
                    ORDER BY cl.id DESC LIMIT 50
                ");
                $txStmt->execute([(int)$activeShift['id']]);
                $transactions = $txStmt->fetchAll();
            }

            // Latest closed shift to suggest opening float
            $lastClosed = $db->query("
                SELECT s.id, s.actual_cash, s.expected_cash, s.discrepancy, s.ended_at, u.full_name
                FROM shift_sessions s
                JOIN users u ON s.user_id = u.id
                WHERE s.status != 'Open'
                ORDER BY s.id DESC LIMIT 1
            ")->fetch() ?: null;

            echo json_encode([
                'success' => true,
                'active_shift' => $activeShift,
                'transactions' => $transactions,
                'last_closed_shift' => $lastClosed,
            ]);
            return;
        }

        // GET /api/shifts/transactions?shift_id=... - Inspect all ledger rows for a specific shift
        if ($sub === 'transactions') {
            $shiftId = isset($queryParams['shift_id']) ? (int)$queryParams['shift_id'] : 0;
            if (!$shiftId) {
                http_response_code(400);
                echo json_encode(['error' => 'shift_id is required']);
                return;
            }

            $sStmt = $db->prepare("
                SELECT s.*, u.full_name, u.username, u.role
                FROM shift_sessions s
                JOIN users u ON s.user_id = u.id
                WHERE s.id = ?
            ");
            $sStmt->execute([$shiftId]);
            $shift = $sStmt->fetch();
            if (!$shift) {
                http_response_code(404);
                echo json_encode(['error' => 'Shift session not found']);
                return;
            }

            $metrics = computeShiftDrawerMetrics($db, $shiftId, (float)$shift['opening_cash']);
            $shift = array_merge($shift, $metrics);

            $txStmt = $db->prepare("
                SELECT cl.*, p.mr_no, p.ipd_no, p.name as patient_name, u.full_name as staff_name
                FROM cash_ledger cl
                LEFT JOIN patients p ON cl.patient_id = p.id
                LEFT JOIN users u ON cl.user_id = u.id
                WHERE cl.shift_session_id = ?
                ORDER BY cl.id ASC
            ");
            $txStmt->execute([$shiftId]);

            echo json_encode([
                'success' => true,
                'shift' => $shift,
                'transactions' => $txStmt->fetchAll(),
            ]);
            return;
        }

        // GET /api/shifts - All shifts for Admin Audit & Reception history
        $stmt = $db->query("
            SELECT s.*, u.full_name, u.username, u.role
            FROM shift_sessions s
            JOIN users u ON s.user_id = u.id
            ORDER BY s.id DESC LIMIT 100
        ");
        $shifts = $stmt->fetchAll();

        $flaggedCount = 0;
        $overtimeCount = 0;
        $totalShortage = 0.0;

        foreach ($shifts as &$s) {
            $metrics = computeShiftDrawerMetrics($db, (int)$s['id'], (float)$s['opening_cash']);
            $s['cash_in'] = $metrics['cash_in'];
            $s['advances_cash'] = $metrics['advances_cash'];
            $s['cash_out'] = $metrics['cash_out'];
            $s['non_cash_in'] = $metrics['non_cash_in'];
            if ($s['status'] === 'Open') {
                $s['expected_cash'] = $metrics['expected_cash'];
            }
            $isHandoverFlagged = (($s['handover_status'] ?? '') === 'Flagged');
            if ($s['status'] === 'Flagged' || $isHandoverFlagged) {
                $flaggedCount++;
            }
            if ((int)$s['is_overtime'] === 1 || (float)$s['overtime_hours'] > 0) {
                $overtimeCount++;
            }
            if ($s['status'] === 'Flagged' && $s['discrepancy'] !== null && (float)$s['discrepancy'] < 0) {
                $totalShortage += abs((float)$s['discrepancy']);
            }
            if ($isHandoverFlagged && isset($s['handover_variance']) && (float)$s['handover_variance'] < 0) {
                $totalShortage += abs((float)$s['handover_variance']);
            }
        }

        echo json_encode([
            'success' => true,
            'shifts' => $shifts,
            'stats' => [
                'total_shifts' => count($shifts),
                'flagged_shifts' => $flaggedCount,
                'overtime_shifts' => $overtimeCount,
                'total_shortage' => $totalShortage,
            ],
        ]);
        return;
    }

    if ($method === 'POST') {
        $data = json_decode(file_get_contents('php://input'), true) ?? [];

        // POST /api/shifts/schedules/delete - deactivate/delete a custom shift schedule
        if ($sub === 'schedules' && ($uriParts[3] ?? '') === 'delete') {
            $id = (int)($data['id'] ?? 0);
            if (!$id) {
                http_response_code(400);
                echo json_encode(['error' => 'Schedule id is required']);
                return;
            }
            $db->prepare("DELETE FROM shift_schedules WHERE id = ?")->execute([$id]);
            echo json_encode(['success' => true, 'message' => 'Shift schedule deleted']);
            return;
        }

        // POST /api/shifts/schedules - Admin create or update custom 12-hour shift timing
        if ($sub === 'schedules') {
            $id = !empty($data['id']) ? (int)$data['id'] : 0;
            $shiftName = trim($data['shift_name'] ?? '');
            $startTime = trim($data['start_time'] ?? '');
            $endTime = trim($data['end_time'] ?? '');

            if ($shiftName === '' || $startTime === '' || $endTime === '') {
                http_response_code(400);
                echo json_encode(['error' => 'shift_name, start_time, and end_time are required (12-hour format)']);
                return;
            }

            if ($id > 0) {
                $stmt = $db->prepare("
                    UPDATE shift_schedules
                    SET shift_name = ?, start_time = ?, end_time = ?, updated_at = CURRENT_TIMESTAMP
                    WHERE id = ?
                ");
                $stmt->execute([$shiftName, $startTime, $endTime, $id]);
                echo json_encode([
                    'success' => true,
                    'message' => "Updated {$shiftName} shift ({$startTime} - {$endTime})",
                ]);
            } else {
                $stmt = $db->prepare("
                    INSERT INTO shift_schedules (shift_name, start_time, end_time, is_active)
                    VALUES (?, ?, ?, 1)
                ");
                $stmt->execute([$shiftName, $startTime, $endTime]);
                http_response_code(201);
                echo json_encode([
                    'success' => true,
                    'message' => "Added {$shiftName} shift ({$startTime} - {$endTime})",
                    'id' => (int)$db->lastInsertId(),
                ]);
            }
            return;
        }

        // POST /api/shifts/start
        if ($sub === 'start') {
            $userId = (int)($data['user_id'] ?? 0);
            $shiftType = trim($data['shift_type'] ?? 'Morning');
            $isOvertime = !empty($data['is_overtime']) || $shiftType === 'Overtime' ? 1 : 0;
            $overtimeReason = trim($data['overtime_reason'] ?? '');
            $openingCash = max(0.0, (float)($data['opening_cash'] ?? 0));

            if (!$userId) {
                http_response_code(400);
                echo json_encode(['error' => 'user_id is required to start a shift']);
                return;
            }

            $existing = findOpenShiftForUser($db, $userId);
            if ($existing) {
                http_response_code(409);
                echo json_encode(['error' => 'You already have an open shift session. Close it before starting a new one.']);
                return;
            }

            // Compare opening cash against previous closed shift's actual closing cash
            $prevShift = $db->query("
                SELECT id, actual_cash
                FROM shift_sessions
                WHERE status != 'Open' AND actual_cash IS NOT NULL
                ORDER BY id DESC LIMIT 1
            ")->fetch();
            $prevShiftId = $prevShift ? (int)$prevShift['id'] : null;
            $prevClosingCash = $prevShift ? (float)$prevShift['actual_cash'] : null;
            $handoverVariance = ($prevClosingCash !== null) ? ($openingCash - $prevClosingCash) : 0.0;
            $handoverStatus = (abs($handoverVariance) > 0.5) ? 'Flagged' : 'Matched';

            $stmt = $db->prepare("
                INSERT INTO shift_sessions (
                    user_id, shift_type, is_overtime, overtime_reason,
                    opening_cash, expected_cash, status,
                    previous_shift_id, previous_closing_cash, handover_variance, handover_status
                ) VALUES (?, ?, ?, ?, ?, ?, 'Open', ?, ?, ?, ?)
            ");
            $stmt->execute([
                $userId, $shiftType, $isOvertime, $overtimeReason,
                $openingCash, $openingCash,
                $prevShiftId, $prevClosingCash, $handoverVariance, $handoverStatus
            ]);
            $shiftId = (int)$db->lastInsertId();

            $sStmt = $db->prepare("
                SELECT s.*, u.full_name, u.username, u.role
                FROM shift_sessions s JOIN users u ON s.user_id = u.id
                WHERE s.id = ?
            ");
            $sStmt->execute([$shiftId]);

            $msg = "{$shiftType} shift started with opening drawer Rs. " . number_format($openingCash, 0);
            if ($handoverStatus === 'Flagged') {
                $msg .= $handoverVariance < 0
                    ? " — Handover Shortage of Rs. " . number_format(abs($handoverVariance), 0) . " flagged for Admin Audit!"
                    : " — Handover Excess of Rs. " . number_format($handoverVariance, 0) . " flagged for Admin Audit.";
            }

            http_response_code(201);
            echo json_encode([
                'success' => true,
                'message' => $msg,
                'handover_variance' => $handoverVariance,
                'handover_status' => $handoverStatus,
                'shift' => $sStmt->fetch(),
            ]);
            return;
        }

        // POST /api/shifts/close
        if ($sub === 'close') {
            $shiftId = (int)($data['shift_id'] ?? 0);
            if (!$shiftId || !isset($data['actual_cash'])) {
                http_response_code(400);
                echo json_encode(['error' => 'shift_id and actual_cash are required']);
                return;
            }

            $stmt = $db->prepare("SELECT * FROM shift_sessions WHERE id = ?");
            $stmt->execute([$shiftId]);
            $shift = $stmt->fetch();
            if (!$shift) {
                http_response_code(404);
                echo json_encode(['error' => 'Shift session not found']);
                return;
            }
            if ($shift['status'] !== 'Open') {
                http_response_code(400);
                echo json_encode(['error' => 'Shift session is already closed']);
                return;
            }

            $metrics = computeShiftDrawerMetrics($db, $shiftId, (float)$shift['opening_cash']);
            $expectedCash = $metrics['expected_cash'];
            $actualCash = (float)$data['actual_cash'];
            $discrepancy = $actualCash - $expectedCash;
            $status = (abs($discrepancy) > 0.5) ? 'Flagged' : 'Closed';

            $overtimeHours = isset($data['overtime_hours']) ? max(0.0, (float)$data['overtime_hours']) : (float)$shift['overtime_hours'];
            $overtimeReason = isset($data['overtime_reason']) ? trim($data['overtime_reason']) : ($shift['overtime_reason'] ?? '');
            $isOvertime = ($overtimeHours > 0 || (int)$shift['is_overtime'] === 1) ? 1 : 0;
            $handoverTo = trim($data['handover_to_name'] ?? '');
            $closingNotes = trim($data['closing_notes'] ?? '');

            $uStmt = $db->prepare("
                UPDATE shift_sessions
                SET expected_cash = ?, actual_cash = ?, discrepancy = ?,
                    is_overtime = ?, overtime_hours = ?, overtime_reason = ?,
                    handover_to_name = ?, closing_notes = ?, status = ?, ended_at = CURRENT_TIMESTAMP
                WHERE id = ?
            ");
            $uStmt->execute([
                $expectedCash, $actualCash, $discrepancy,
                $isOvertime, $overtimeHours, $overtimeReason,
                $handoverTo, $closingNotes, $status, $shiftId
            ]);

            echo json_encode([
                'success' => true,
                'status' => $status,
                'expected_cash' => $expectedCash,
                'actual_cash' => $actualCash,
                'discrepancy' => $discrepancy,
                'message' => $status === 'Flagged'
                    ? "Shift closed with discrepancy of Rs. " . number_format($discrepancy, 0) . " (Flagged for Admin Audit)"
                    : "Shift balanced and closed cleanly.",
            ]);
            return;
        }

        // POST /api/shifts/resolve - Admin resolves a Flagged shift discrepancy
        if ($sub === 'resolve') {
            $shiftId = (int)($data['shift_id'] ?? 0);
            $auditAction = trim($data['audit_action'] ?? '');
            $auditNotes = trim($data['audit_notes'] ?? '');
            $reviewedBy = trim($data['reviewed_by_name'] ?? 'Admin');

            if (!$shiftId || $auditAction === '') {
                http_response_code(400);
                echo json_encode(['error' => 'shift_id and audit_action are required']);
                return;
            }

            $sStmt = $db->prepare("SELECT * FROM shift_sessions WHERE id = ?");
            $sStmt->execute([$shiftId]);
            $shift = $sStmt->fetch();
            if (!$shift) {
                http_response_code(404);
                echo json_encode(['error' => 'Shift session not found']);
                return;
            }
            $hasHandoverFlag = (($shift['handover_status'] ?? '') === 'Flagged');
            if ($shift['status'] === 'Open' && !$hasHandoverFlag) {
                http_response_code(400);
                echo json_encode(['error' => 'Cannot resolve an Open shift without a flagged handover discrepancy.']);
                return;
            }

            $newStatus = ($shift['status'] === 'Open') ? 'Open' : 'Resolved';
            $newHandoverStatus = $hasHandoverFlag ? 'Resolved' : ($shift['handover_status'] ?? 'Matched');

            $uStmt = $db->prepare("
                UPDATE shift_sessions
                SET status = ?,
                    handover_status = ?,
                    audit_action = ?,
                    audit_notes = ?,
                    reviewed_by_name = ?,
                    reviewed_at = CURRENT_TIMESTAMP
                WHERE id = ?
            ");
            $uStmt->execute([$newStatus, $newHandoverStatus, $auditAction, $auditNotes, $reviewedBy, $shiftId]);

            echo json_encode([
                'success' => true,
                'message' => "Shift #{$shiftId} marked Resolved ({$auditAction}).",
            ]);
            return;
        }
    }

    http_response_code(405);
    echo json_encode(['error' => 'Method or shift route not allowed']);
}

function handlePanelsRoutes(PDO $db, string $method): void {
    if ($method === 'GET') {
        $rows = $db->query("SELECT * FROM panels WHERE is_active = 1 ORDER BY id ASC")->fetchAll();
        echo json_encode(['success' => true, 'panels' => $rows]);
        return;
    }

    if ($method === 'POST') {
        $data = json_decode(file_get_contents('php://input'), true) ?? [];
        $name = trim($data['name'] ?? '');
        $code = trim($data['code'] ?? '');
        if ($name === '') {
            http_response_code(400);
            echo json_encode(['error' => 'Panel name is required']);
            return;
        }
        $stmt = $db->prepare("INSERT INTO panels (name, code, is_active) VALUES (?, ?, 1)");
        $stmt->execute([$name, $code]);
        http_response_code(201);
        echo json_encode(['success' => true, 'panel_id' => (int)$db->lastInsertId()]);
        return;
    }

    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
}
