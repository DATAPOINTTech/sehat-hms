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
    $refundsOut = 0.0;
    $paymentsOut = 0.0;
    $handoverOut = 0.0;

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
                if ($row['entry_type'] === 'Refund') {
                    $refundsOut += $amt;
                } elseif ($row['entry_type'] === 'Handover') {
                    $handoverOut += $amt;
                } else {
                    $paymentsOut += $amt;
                }
            }
        }
    }

    return [
        'cash_in' => $cashIn,
        'advances_cash' => $advancesCash,
        'cash_out' => $cashOut,
        'refunds_out' => $refundsOut,
        'payments_out' => $paymentsOut,
        'handover_out' => $handoverOut,
        'non_cash_in' => $nonCashIn,
        'expected_cash' => $openingCash + $cashIn - $cashOut,
    ];
}

/**
 * Automatically closes & flags any unclosed shifts from previous local days (PKT, UTC+5)
 * so a new day always starts fresh without carrying over yesterday's open drawer.
 */
function autoCloseStalePreviousDayShifts(PDO $db): void {
    $stale = $db->query("
        SELECT id, opening_cash, closing_notes
        FROM shift_sessions
        WHERE status = 'Open'
          AND date(started_at, '+5 hours') < date('now', '+5 hours')
    ")->fetchAll();

    foreach ($stale as $s) {
        $shiftId = (int)$s['id'];
        $metrics = computeShiftDrawerMetrics($db, $shiftId, (float)$s['opening_cash']);
        $expectedCash = $metrics['expected_cash'];
        $existingNotes = trim($s['closing_notes'] ?? '');
        $autoNote = 'Auto-flagged: unclosed shift from previous day (daily reset)';
        $notes = $existingNotes !== '' ? "{$existingNotes} | {$autoNote}" : $autoNote;

        $uStmt = $db->prepare("
            UPDATE shift_sessions
            SET expected_cash = ?, status = 'Flagged', closing_notes = ?, ended_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status = 'Open'
        ");
        $uStmt->execute([$expectedCash, $notes, $shiftId]);
    }
}

/**
 * Helper to find currently open shift for a user (or latest open shift).
 */
function findOpenShiftForUser(PDO $db, ?int $userId): ?array {
    autoCloseStalePreviousDayShifts($db);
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
    string $referenceNo = '',
    string $payeeName = '',
    string $serviceCategory = ''
): void {
    if ($amount <= 0) return;

    if (!$shiftSessionId && $userId) {
        $openShift = findOpenShiftForUser($db, $userId);
        if ($openShift) {
            $shiftSessionId = (int)$openShift['id'];
        }
    }

    if ($referenceNo === '') {
        $maxId = (int)$db->query("SELECT COALESCE(MAX(id), 0) FROM cash_ledger")->fetchColumn();
        $referenceNo = ($direction === 'OUT')
            ? (string)(62525 + $maxId)
            : (string)(273100 + $maxId);
    }

    $handoverAmt = ($entryType === 'Handover') ? $amount : 0.0;
    $svcCat = $serviceCategory !== '' ? $serviceCategory : $entryType;

    $stmt = $db->prepare("
        INSERT INTO cash_ledger (
            shift_session_id, user_id, patient_id, invoice_id,
            entry_type, direction, amount, payment_method, reference_no, description,
            payee_name, service_category, handover_amount
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        $payeeName,
        $svcCat,
        $handoverAmt,
    ]);
}

function handleShiftsRoutes(PDO $db, string $method, array $uriParts, ?string $queryString): void {
    $sub = $uriParts[2] ?? '';
    parse_str($queryString ?? '', $queryParams);

    if ($method === 'GET') {
        // GET /api/shifts/statement?from=YYYY-MM-DD&to=YYYY-MM-DD&user_id=...
        if ($sub === 'statement') {
            $from = trim($queryParams['from'] ?? date('Y-m-d'));
            $to = trim($queryParams['to'] ?? date('Y-m-d'));
            $filterUserId = isset($queryParams['user_id']) && $queryParams['user_id'] !== '' ? (int)$queryParams['user_id'] : 0;

            // Use the latest shift cash count/opening float before the report date as
            // a checkpoint, then apply cash ledger movements since that checkpoint.
            $checkpointSql = "
                SELECT
                    CASE
                        WHEN status != 'Open' AND ended_at IS NOT NULL AND date(ended_at) < ?
                        THEN COALESCE(actual_cash, expected_cash, opening_cash, 0)
                        ELSE opening_cash
                    END AS cash_balance,
                    CASE
                        WHEN status != 'Open' AND ended_at IS NOT NULL AND date(ended_at) < ?
                        THEN ended_at
                        ELSE started_at
                    END AS checkpoint_at
                FROM shift_sessions
                WHERE date(started_at) < ?
            ";
            $checkpointParams = [$from, $from, $from];
            if ($filterUserId > 0) {
                $checkpointSql .= " AND user_id = ?";
                $checkpointParams[] = $filterUserId;
            }
            $checkpointSql .= " ORDER BY datetime(checkpoint_at) DESC, id DESC LIMIT 1";
            $checkpointStmt = $db->prepare($checkpointSql);
            $checkpointStmt->execute($checkpointParams);
            $checkpoint = $checkpointStmt->fetch() ?: null;

            $openingBalance = $checkpoint ? (float)($checkpoint['cash_balance'] ?? 0) : 0.0;
            $preSql = "
                SELECT direction, payment_method, amount
                FROM cash_ledger
                WHERE date(created_at) < ?
            ";
            $preParams = [$from];
            if ($checkpoint) {
                $preSql .= " AND datetime(created_at) > datetime(?)";
                $preParams[] = $checkpoint['checkpoint_at'];
            }
            if ($filterUserId > 0) {
                $preSql .= " AND user_id = ?";
                $preParams[] = $filterUserId;
            }
            $preStmt = $db->prepare($preSql);
            $preStmt->execute($preParams);
            foreach ($preStmt->fetchAll() as $pr) {
                $isCash = str_contains(strtolower($pr['payment_method'] ?? 'Cash'), 'cash');
                if (!$isCash) continue;
                $openingBalance += ($pr['direction'] === 'IN') ? (float)$pr['amount'] : -(float)$pr['amount'];
            }

            // If no earlier shift exists, use the first shift float in the report range.
            if (!$checkpoint) {
                $firstShiftSql = "SELECT COALESCE(opening_cash, 0) FROM shift_sessions WHERE date(started_at) >= ? AND date(started_at) <= ?";
                $fsParams = [$from, $to];
                if ($filterUserId > 0) {
                    $firstShiftSql .= " AND user_id = ?";
                    $fsParams[] = $filterUserId;
                }
                $firstShiftSql .= " ORDER BY datetime(started_at) ASC, id ASC LIMIT 1";
                $fsStmt = $db->prepare($firstShiftSql);
                $fsStmt->execute($fsParams);
                $firstOpening = $fsStmt->fetchColumn();
                if ($firstOpening !== false && $openingBalance == 0.0) {
                    $openingBalance += (float)$firstOpening;
                }
            }

            $sql = "
                SELECT cl.*, u.username, u.full_name as staff_name,
                       p.mr_no, p.ipd_no, p.name as patient_name, p.surname as patient_surname
                FROM cash_ledger cl
                LEFT JOIN users u ON cl.user_id = u.id
                LEFT JOIN patients p ON cl.patient_id = p.id
                WHERE date(cl.created_at) >= ? AND date(cl.created_at) <= ?
            ";
            $params = [$from, $to];
            if ($filterUserId > 0) {
                $sql .= " AND cl.user_id = ?";
                $params[] = $filterUserId;
            }
            $sql .= " ORDER BY cl.id ASC";

            $stmt = $db->prepare($sql);
            $stmt->execute($params);
            $rawRows = $stmt->fetchAll();

            $runningCash = $openingBalance;
            $totCash = 0.0;
            $totCard = 0.0;
            $totRefund = 0.0;
            $totPayment = 0.0;
            $totHandover = 0.0;

            $statementRows = [];
            foreach ($rawRows as $r) {
                $amt = (float)$r['amount'];
                $method = strtolower(trim($r['payment_method'] ?? 'Cash'));
                $isCash = str_contains($method, 'cash');

                $cashCol = 0.0;
                $cardCol = 0.0;
                $refundCol = 0.0;
                $paymentCol = 0.0;
                $handoverCol = 0.0;

                if ($r['direction'] === 'IN') {
                    if ($isCash) {
                        $cashCol = $amt;
                        $runningCash += $amt;
                        $totCash += $amt;
                    } else {
                        $cardCol = $amt;
                        $totCard += $amt;
                    }
                } else {
                    if ($r['entry_type'] === 'Refund') {
                        $refundCol = $amt;
                        $totRefund += $amt;
                    } elseif ($r['entry_type'] === 'Handover') {
                        $handoverCol = $amt;
                        $totHandover += $amt;
                    } else {
                        $paymentCol = $amt;
                        $totPayment += $amt;
                    }
                    if ($isCash) {
                        $runningCash -= $amt;
                    }
                }

                $statementRows[] = [
                    's_no' => 326400 + (int)$r['id'],
                    'ref_no' => $r['reference_no'] ?: (string)(273100 + (int)$r['id']),
                    'receipt_date' => $r['created_at'],
                    'service' => $r['description'],
                    'entry_type' => $r['entry_type'],
                    'cash' => $cashCol,
                    'credit_card' => $cardCol,
                    'refund' => $refundCol,
                    'payment' => $paymentCol,
                    'comp_crw' => (float)($r['comp_crw'] ?? 0),
                    'hand_over' => $handoverCol,
                    'cash_in_hand' => $runningCash,
                    'user' => strtoupper($r['username'] ?: 'SYSTEM'),
                    'staff_name' => $r['staff_name'] ?: 'System',
                ];
            }

            echo json_encode([
                'success' => true,
                'hospital_name' => 'SEHAT MEDICAL & TRAUMA CENTRE',
                'from' => $from,
                'to' => $to,
                'opening_balance' => $openingBalance,
                'closing_balance' => $runningCash,
                'totals' => [
                    'cash' => $totCash,
                    'credit_card' => $totCard,
                    'refund' => $totRefund,
                    'payment' => $totPayment,
                    'hand_over' => $totHandover,
                ],
                'rows' => $statementRows,
            ]);
            return;
        }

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
            autoCloseStalePreviousDayShifts($db);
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

            // Latest closed shift from TODAY only to suggest opening float (new day starts fresh at 0)
            $lastClosed = $db->query("
                SELECT s.id, s.actual_cash, s.expected_cash, s.discrepancy, s.ended_at, u.full_name
                FROM shift_sessions s
                JOIN users u ON s.user_id = u.id
                WHERE s.status != 'Open'
                  AND date(s.started_at, '+5 hours') = date('now', '+5 hours')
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
        autoCloseStalePreviousDayShifts($db);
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
            autoCloseStalePreviousDayShifts($db);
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

            // Compare opening cash against previous closed shift from TODAY only (daily reset on new day)
            $prevShift = $db->query("
                SELECT id, actual_cash
                FROM shift_sessions
                WHERE status != 'Open' AND actual_cash IS NOT NULL
                  AND date(started_at, '+5 hours') = date('now', '+5 hours')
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

        // POST /api/shifts/outflow - Record Doctor Payout, Refund, Over Close, or Handover from Drawer
        if ($sub === 'outflow') {
            $shiftSessionId = !empty($data['shift_session_id']) ? (int)$data['shift_session_id'] : null;
            $userId = !empty($data['user_id']) ? (int)$data['user_id'] : null;
            $patientId = !empty($data['patient_id']) ? (int)$data['patient_id'] : null;
            $outflowType = trim($data['outflow_type'] ?? 'Doctor Payout');
            $payeeName = trim($data['payee_name'] ?? '');
            $amount = (float)($data['amount'] ?? 0);
            $notes = trim($data['description'] ?? '');
            $referenceNo = trim($data['reference_no'] ?? '');

            $allowedTypes = ['Doctor Payout', 'Refund', 'Over Close', 'Handover', 'Drawer Expense'];
            if (!in_array($outflowType, $allowedTypes, true) || $amount <= 0) {
                http_response_code(400);
                echo json_encode(['error' => 'Valid outflow_type and positive amount are required']);
                return;
            }

            $isAdmin = isAdminUser($db, $userId);
            $openShift = requireActiveOpenShift($db, $shiftSessionId, $userId);
            if (!$openShift && !$isAdmin) {
                http_response_code(403);
                echo json_encode(['error' => 'Active shift required before recording a cash drawer outflow.']);
                return;
            }
            if ($openShift) {
                $shiftSessionId = (int)$openShift['id'];
                if (!$userId) $userId = (int)$openShift['user_id'];
            }

            $patLabel = '';
            if ($patientId) {
                $pStmt = $db->prepare("SELECT mr_no, ipd_no, name, surname FROM patients WHERE id = ?");
                $pStmt->execute([$patientId]);
                $pat = $pStmt->fetch();
                if ($pat) {
                    $patLabel = trim("{$pat['name']} {$pat['surname']}") . " (" . ($pat['ipd_no'] ?: $pat['mr_no']) . ")";
                }
            }

            if ($notes !== '') {
                $desc = $notes;
            } elseif ($outflowType === 'Over Close') {
                $desc = "Payee OVER CLOSE PAID TO " . number_format($amount, 0) . "/=";
                $payeeName = $payeeName !== '' ? $payeeName : 'OVER CLOSE';
            } elseif ($outflowType === 'Doctor Payout') {
                $docLabel = $payeeName !== '' ? strtoupper($payeeName) : 'CONSULTANT';
                $ptnPart = $patLabel !== '' ? " PTN {$patLabel}" : '';
                $desc = "Payee {$docLabel}{$ptnPart} PAID TO " . number_format($amount, 0) . "/=";
            } elseif ($outflowType === 'Refund') {
                $desc = "Refund" . ($patLabel !== '' ? " — {$patLabel}" : ($payeeName !== '' ? " to {$payeeName}" : ''));
            } elseif ($outflowType === 'Handover') {
                $desc = "Hand over" . ($payeeName !== '' ? " to {$payeeName}" : '');
            } else {
                $desc = "{$outflowType}" . ($payeeName !== '' ? " — {$payeeName}" : '');
            }

            recordCashLedgerEntry(
                $db,
                $shiftSessionId,
                $userId,
                $patientId,
                null,
                $outflowType,
                'OUT',
                $amount,
                'Cash',
                $desc,
                $referenceNo,
                $payeeName,
                $outflowType
            );

            http_response_code(201);
            echo json_encode([
                'success' => true,
                'message' => "{$outflowType} of Rs. " . number_format($amount, 0) . " recorded in drawer ledger.",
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
