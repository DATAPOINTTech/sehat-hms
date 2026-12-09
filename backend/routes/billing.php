<?php
// backend/routes/billing.php

function handleBillingRoutes(PDO $db, string $method, array $uriParts, ?string $queryString): void {
    $sub = $uriParts[2] ?? '';

    if ($method === 'GET') {
        parse_str($queryString ?? '', $queryParams);

        // GET /api/billing/hospital-template?patient_id=...
        if ($sub === 'hospital-template') {
            $patientId = isset($queryParams['patient_id']) ? (int)$queryParams['patient_id'] : 0;
            if (!$patientId) {
                http_response_code(400);
                echo json_encode(['error' => 'patient_id is required']);
                return;
            }

            $pStmt = $db->prepare("
                SELECT p.*,
                       d.name as consultant_name, d.consultation_fee,
                       r.room_number as active_room_no,
                       COALESCE(NULLIF(p.temp_consultant_name, ''), d.name, '') as display_consultant,
                       COALESCE(NULLIF(r.room_number, ''), p.current_room_no, '') as display_room
                FROM patients p
                LEFT JOIN doctors d ON p.consultant_id = d.id
                LEFT JOIN admissions a ON a.patient_id = p.id AND a.status = 'Active'
                LEFT JOIN rooms r ON a.room_id = r.id
                WHERE p.id = ?
            ");
            $pStmt->execute([$patientId]);
            $patient = $pStmt->fetch();
            if (!$patient) {
                http_response_code(404);
                echo json_encode(['error' => 'Patient not found']);
                return;
            }

            // Latest active (or most recent) admission & stay totals
            $admStmt = $db->prepare("
                SELECT a.*, r.room_number, r.ward_category, r.has_ac, r.ac_working
                FROM admissions a
                LEFT JOIN rooms r ON a.room_id = r.id
                WHERE a.patient_id = ?
                ORDER BY CASE WHEN a.status = 'Active' THEN 0 ELSE 1 END, a.id DESC
                LIMIT 1
            ");
            $admStmt->execute([$patientId]);
            $admission = $admStmt->fetch() ?: null;

            $icuRate = 0.0; $icuQty = 0;
            $roomRate = 0.0; $roomQty = 0;
            $acRate = 0.0; $acQty = 0;
            $roomLabel = $patient['display_room'] ?: 'OPD';

            if ($admission && function_exists('computeAdmissionStayTotals')) {
                $totals = computeAdmissionStayTotals($db, (int)$admission['id']);
                foreach ($totals['stays'] as $st) {
                    if (stripos($st['ward_category'], 'ICU') !== false) {
                        $icuQty += (int)$st['computed_days'];
                        $icuRate = (float)$st['room_rate'];
                    } else {
                        $roomQty += (int)$st['computed_days'];
                        $roomRate = (float)$st['room_rate'];
                    }
                    if ((float)$st['ac_rate'] > 0 && (int)$st['computed_ac_days'] > 0) {
                        $acQty += (int)$st['computed_ac_days'];
                        $acRate = (float)$st['ac_rate'];
                    }
                }
                if (!empty($admission['room_number'])) {
                    $acTag = ((int)($admission['has_ac'] ?? 0) === 1 && (int)($admission['ac_working'] ?? 1) === 1) ? ' AC' : '';
                    $roomLabel = "ROOM NO # ({$admission['room_number']}){$acTag}";
                }
            }

            // Lab Orders total
            $lStmt = $db->prepare("
                SELECT COALESCE(SUM(lc.fee), 0)
                FROM lab_orders lo
                JOIN lab_catalog lc ON lo.test_catalog_id = lc.id
                WHERE lo.patient_id = ?
            ");
            $lStmt->execute([$patientId]);
            $labSum = (float)$lStmt->fetchColumn();

            // Unapplied Advance Deposits
            $advStmt = $db->prepare("
                SELECT COALESCE(SUM(paid_amount), 0)
                FROM invoices
                WHERE patient_id = ? AND invoice_no LIKE 'ADV-%' AND COALESCE(notes, '') NOT LIKE '%[Applied%'
            ");
            $advStmt->execute([$patientId]);
            $availableAdvances = (float)$advStmt->fetchColumn();

            $consultantName = strtoupper(trim($patient['display_consultant'] ?: 'CONSULTANT'));

            // Exact 28-item template matching SEHAT HOSPITAL bill sheet
            $rows = [
                ['description' => 'ICU BED CHARGES', 'rate' => $icuRate, 'quantity' => $icuQty],
                ['description' => 'ROOM CHARGES', 'rate' => $roomRate, 'quantity' => $roomQty],
                ['description' => 'A/C CHARGES', 'rate' => $acRate, 'quantity' => $acQty],
                ['description' => "CONSULTANT VISIT ({$consultantName})", 'rate' => 0, 'quantity' => 0],
                ['description' => 'CONSULTANT VISIT', 'rate' => 0, 'quantity' => 0],
                ['description' => 'ICU INCHARGE VISIT', 'rate' => 0, 'quantity' => 0],
                ['description' => 'O.T CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'ANESTHESIA', 'rate' => 0, 'quantity' => 0],
                ['description' => 'SURGEON CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'X-Ray/C.T Scan/MRI', 'rate' => 0, 'quantity' => 0],
                ['description' => 'BI-PAP CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'OXYGEN CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'SERVICE CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'NEBULIZATION CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'RBS CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'LAB CHARGES', 'rate' => $labSum > 0 ? $labSum : 0, 'quantity' => $labSum > 0 ? 1 : 0],
                ['description' => 'ECHO CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'ECG STICKER CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'ECG CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'O.T TECH CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'MEDICINE CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'FOLY CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'Physiotherapy', 'rate' => 0, 'quantity' => 0],
                ['description' => 'BIRTH CERTIFICATE', 'rate' => 0, 'quantity' => 0],
                ['description' => 'FILE CHARGES', 'rate' => 500, 'quantity' => $admission ? 1 : 0],
                ['description' => 'MONITOR CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'ICU BED SHEET CHARGES', 'rate' => 0, 'quantity' => 0],
                ['description' => 'Blood Transfusions', 'rate' => 0, 'quantity' => 0],
            ];

            echo json_encode([
                'success' => true,
                'patient' => $patient,
                'admission_id' => $admission ? (int)$admission['id'] : null,
                'room_label' => $roomLabel,
                'consultant_label' => $consultantName,
                'available_advances' => $availableAdvances,
                'rows' => $rows,
            ]);
            return;
        }

        // GET /api/billing/patient/:id - unified ledger for MR No
        if ($sub === 'patient' && isset($uriParts[3])) {
            $patientId = (int)$uriParts[3];

            $stmt = $db->prepare("SELECT * FROM patients WHERE id = ?");
            $stmt->execute([$patientId]);
            $patient = $stmt->fetch();
            if (!$patient) {
                http_response_code(404);
                echo json_encode(['error' => 'Patient not found']);
                return;
            }

            // Invoices
            $stmt = $db->prepare("SELECT * FROM invoices WHERE patient_id = ? ORDER BY id DESC");
            $stmt->execute([$patientId]);
            $invoices = $stmt->fetchAll();

            $totalBilled = 0.0;
            $totalPaid = 0.0;

            foreach ($invoices as &$inv) {
                $totalBilled += (float)$inv['total_amount'];
                $totalPaid += (float)$inv['paid_amount'];

                $itStmt = $db->prepare("SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY sort_order ASC, id ASC");
                $itStmt->execute([$inv['id']]);
                $inv['items'] = $itStmt->fetchAll();
            }

            echo json_encode([
                'success' => true,
                'patient' => $patient,
                'invoices' => $invoices,
                'summary' => [
                    'total_billed' => $totalBilled,
                    'total_paid' => $totalPaid,
                    'balance_due' => max(0, $totalBilled - $totalPaid)
                ]
            ]);
            return;
        }

        // GET /api/billing - all invoices overview
        $stmt = $db->query("
            SELECT i.*, p.mr_no, p.ipd_no, p.prefix, p.name as patient_name, p.surname as patient_surname, p.phone as patient_phone
            FROM invoices i
            JOIN patients p ON i.patient_id = p.id
            ORDER BY i.id DESC
        ");
        $invoices = $stmt->fetchAll();

        $totalRevenue = 0.0;
        $totalCollected = 0.0;
        $totalPending = 0.0;

        foreach ($invoices as &$inv) {
            $totalRevenue += (float)$inv['total_amount'];
            $totalCollected += (float)$inv['paid_amount'];

            $itStmt = $db->prepare("SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY sort_order ASC, id ASC");
            $itStmt->execute([$inv['id']]);
            $inv['items'] = $itStmt->fetchAll();
        }
        $totalPending = max(0, $totalRevenue - $totalCollected);

        echo json_encode([
            'success' => true,
            'invoices' => $invoices,
            'stats' => [
                'total_revenue' => $totalRevenue,
                'total_collected' => $totalCollected,
                'total_pending' => $totalPending
            ]
        ]);
        return;
    }

    if ($method === 'POST') {
        $data = json_decode(file_get_contents('php://input'), true) ?? [];

        // Record payment: POST /api/billing/pay
        if ($sub === 'pay') {
            $invoiceId = (int)($data['invoice_id'] ?? 0);
            $paymentAmount = (float)($data['amount'] ?? 0.0);
            $paymentMethod = trim($data['payment_method'] ?? 'Cash');
            $shiftSessionId = !empty($data['shift_session_id']) ? (int)$data['shift_session_id'] : null;
            $collectedBy = !empty($data['collected_by']) ? (int)$data['collected_by'] : null;

            if (!$invoiceId || $paymentAmount <= 0) {
                http_response_code(400);
                echo json_encode(['error' => 'invoice_id and positive payment amount are required']);
                return;
            }

            $isAdmin = function_exists('isAdminUser') && isAdminUser($db, $collectedBy);
            $openShift = function_exists('requireActiveOpenShift')
                ? requireActiveOpenShift($db, $shiftSessionId, $collectedBy)
                : null;
            if (!$openShift && !$isAdmin) {
                http_response_code(403);
                echo json_encode(['error' => 'Active shift required: Please start your shift and open the cash drawer before collecting payments.']);
                return;
            }
            if ($openShift) {
                $shiftSessionId = (int)$openShift['id'];
                if (!$collectedBy) {
                    $collectedBy = (int)$openShift['user_id'];
                }
            }

            $stmt = $db->prepare("SELECT * FROM invoices WHERE id = ?");
            $stmt->execute([$invoiceId]);
            $invoice = $stmt->fetch();
            if (!$invoice) {
                http_response_code(404);
                echo json_encode(['error' => 'Invoice not found']);
                return;
            }

            $newPaid = (float)$invoice['paid_amount'] + $paymentAmount;
            $total = (float)$invoice['total_amount'];

            $newStatus = 'Partial';
            if ($newPaid >= $total) {
                $newStatus = 'Paid';
                $newPaid = $total; // Cap at total
            }

            $uStmt = $db->prepare("
                UPDATE invoices
                SET paid_amount = ?, payment_status = ?, payment_method = ?,
                    shift_session_id = COALESCE(?, shift_session_id),
                    collected_by = COALESCE(?, collected_by)
                WHERE id = ?
            ");
            $uStmt->execute([$newPaid, $newStatus, $paymentMethod, $shiftSessionId, $collectedBy, $invoiceId]);

            if (function_exists('recordCashLedgerEntry')) {
                recordCashLedgerEntry(
                    $db,
                    $shiftSessionId,
                    $collectedBy,
                    (int)$invoice['patient_id'],
                    $invoiceId,
                    'Payment',
                    'IN',
                    $paymentAmount,
                    $paymentMethod,
                    "Payment received for {$invoice['invoice_no']}",
                    $invoice['invoice_no']
                );
            }

            echo json_encode([
                'success' => true,
                'message' => "Payment of Rs. " . number_format($paymentAmount, 0) . " recorded. Status is now {$newStatus}.",
                'invoice_id' => $invoiceId,
                'paid_amount' => $newPaid,
                'payment_status' => $newStatus
            ]);
            return;
        }

        // Record Advance Payment: POST /api/billing/advance
        if ($sub === 'advance') {
            $patientId = (int)($data['patient_id'] ?? 0);
            $amount = (float)($data['amount'] ?? 0.0);
            $paymentMethod = trim($data['payment_method'] ?? 'Cash');
            $notes = trim($data['notes'] ?? 'Patient Advance Deposit');
            $shiftSessionId = !empty($data['shift_session_id']) ? (int)$data['shift_session_id'] : null;
            $collectedBy = !empty($data['collected_by']) ? (int)$data['collected_by'] : null;

            if (!$patientId || $amount <= 0) {
                http_response_code(400);
                echo json_encode(['error' => 'patient_id and positive advance amount are required']);
                return;
            }

            $isAdmin = function_exists('isAdminUser') && isAdminUser($db, $collectedBy);
            $openShift = function_exists('requireActiveOpenShift')
                ? requireActiveOpenShift($db, $shiftSessionId, $collectedBy)
                : null;
            if (!$openShift && !$isAdmin) {
                http_response_code(403);
                echo json_encode(['error' => 'Active shift required: Please start your shift and open the cash drawer before collecting advances.']);
                return;
            }
            if ($openShift) {
                $shiftSessionId = (int)$openShift['id'];
                if (!$collectedBy) {
                    $collectedBy = (int)$openShift['user_id'];
                }
            }

            $pStmt = $db->prepare("SELECT id, mr_no, ipd_no, name, surname FROM patients WHERE id = ?");
            $pStmt->execute([$patientId]);
            $pat = $pStmt->fetch();
            if (!$pat) {
                http_response_code(404);
                echo json_encode(['error' => 'Patient not found']);
                return;
            }

            $year = date('Y');
            $advNo = sprintf("ADV-%s-%04d", $year, rand(1000, 9999));

            $invStmt = $db->prepare("
                INSERT INTO invoices (
                    invoice_no, patient_id, subtotal, discount, tax, total_amount,
                    paid_amount, payment_status, payment_method, notes, shift_session_id, collected_by
                ) VALUES (?, ?, ?, 0, 0, ?, ?, 'Paid', ?, ?, ?, ?)
            ");
            $invStmt->execute([
                $advNo, $patientId, $amount, $amount, $amount,
                $paymentMethod, $notes, $shiftSessionId, $collectedBy
            ]);
            $invId = (int)$db->lastInsertId();

            $db->prepare("
                INSERT INTO invoice_items (invoice_id, item_type, item_description, unit_price, quantity, total_price)
                VALUES (?, 'Other', ?, ?, 1, ?)
            ")->execute([$invId, "Advance Deposit ({$notes})", $amount, $amount]);

            if (function_exists('recordCashLedgerEntry')) {
                $patLabel = trim("{$pat['name']} {$pat['surname']}");
                $patRef = !empty($pat['ipd_no']) ? $pat['ipd_no'] : $pat['mr_no'];
                recordCashLedgerEntry(
                    $db,
                    $shiftSessionId,
                    $collectedBy,
                    $patientId,
                    $invId,
                    'Advance',
                    'IN',
                    $amount,
                    $paymentMethod,
                    "Advance payment — {$patLabel} ({$patRef})",
                    $advNo
                );
            }

            http_response_code(201);
            echo json_encode([
                'success' => true,
                'message' => "Advance of Rs. " . number_format($amount, 0) . " recorded ({$advNo}).",
                'invoice_no' => $advNo,
                'invoice_id' => $invId,
            ]);
            return;
        }

        // Billing Correction & Invoice Adjustment: POST /api/billing/correct
        if ($sub === 'correct') {
            $invoiceId = (int)($data['invoice_id'] ?? 0);
            if (!$invoiceId) {
                http_response_code(400);
                echo json_encode(['error' => 'invoice_id is required']);
                return;
            }

            $stmt = $db->prepare("SELECT * FROM invoices WHERE id = ?");
            $stmt->execute([$invoiceId]);
            $invoice = $stmt->fetch();
            if (!$invoice) {
                http_response_code(404);
                echo json_encode(['error' => 'Invoice not found']);
                return;
            }

            // Optional remove item
            if (!empty($data['remove_item_id'])) {
                $db->prepare("DELETE FROM invoice_items WHERE id = ? AND invoice_id = ?")
                   ->execute([(int)$data['remove_item_id'], $invoiceId]);
            }

            // Optional add adjustment / correction item
            if (!empty($data['add_item']) && !empty($data['add_item']['item_description'])) {
                $it = $data['add_item'];
                $uPrice = (float)($it['unit_price'] ?? 0);
                $qty = max(1, (int)($it['quantity'] ?? 1));
                $tPrice = $uPrice * $qty;
                $db->prepare("
                    INSERT INTO invoice_items (invoice_id, item_type, item_description, unit_price, quantity, total_price)
                    VALUES (?, ?, ?, ?, ?, ?)
                ")->execute([
                    $invoiceId,
                    trim($it['item_type'] ?? 'Other'),
                    trim($it['item_description']),
                    $uPrice,
                    $qty,
                    $tPrice
                ]);
            }

            // Recalculate subtotal from invoice_items
            $sumStmt = $db->prepare("SELECT COALESCE(SUM(total_price), 0) FROM invoice_items WHERE invoice_id = ?");
            $sumStmt->execute([$invoiceId]);
            $newSubtotal = (float)$sumStmt->fetchColumn();

            $discount = isset($data['discount']) ? (float)$data['discount'] : (float)$invoice['discount'];
            $tax = isset($data['tax']) ? (float)$data['tax'] : (float)$invoice['tax'];
            $paidAmount = isset($data['paid_amount']) ? (float)$data['paid_amount'] : (float)$invoice['paid_amount'];
            $notes = isset($data['notes']) ? trim($data['notes']) : ($invoice['notes'] ?? '');

            $newTotal = max(0.0, $newSubtotal - $discount + $tax);
            if ($paidAmount >= $newTotal && $newTotal > 0) {
                $newStatus = 'Paid';
            } elseif ($newTotal == 0.0) {
                $newStatus = 'Paid';
            } elseif ($paidAmount > 0) {
                $newStatus = 'Partial';
            } else {
                $newStatus = 'Unpaid';
            }

            $db->prepare("
                UPDATE invoices
                SET subtotal = ?, discount = ?, tax = ?, total_amount = ?, paid_amount = ?, payment_status = ?, notes = ?
                WHERE id = ?
            ")->execute([$newSubtotal, $discount, $tax, $newTotal, $paidAmount, $newStatus, $notes, $invoiceId]);

            echo json_encode([
                'success' => true,
                'message' => "Invoice {$invoice['invoice_no']} corrected. New Total: Rs. " . number_format($newTotal, 0),
                'invoice_id' => $invoiceId,
                'subtotal' => $newSubtotal,
                'total_amount' => $newTotal,
                'payment_status' => $newStatus
            ]);
            return;
        }

        // Create 28-Item Hospital Bill: POST /api/billing/hospital-bill
        if ($sub === 'hospital-bill') {
            $patientId = (int)($data['patient_id'] ?? 0);
            $admissionId = !empty($data['admission_id']) ? (int)$data['admission_id'] : null;
            $roomLabel = trim($data['room_label'] ?? '');
            $consultantLabel = trim($data['consultant_label'] ?? '');
            $rows = $data['rows'] ?? [];
            $discount = max(0.0, (float)($data['discount'] ?? 0));
            $applyAdvances = !empty($data['apply_advances']);
            $cashReceivedNow = max(0.0, (float)($data['cash_received_now'] ?? 0));
            $paymentMethod = trim($data['payment_method'] ?? 'Cash');
            $notes = trim($data['notes'] ?? '');
            $shiftSessionId = !empty($data['shift_session_id']) ? (int)$data['shift_session_id'] : null;
            $collectedBy = !empty($data['collected_by']) ? (int)$data['collected_by'] : null;

            if (!$patientId || !is_array($rows)) {
                http_response_code(400);
                echo json_encode(['error' => 'patient_id and rows array are required']);
                return;
            }

            if ($cashReceivedNow > 0) {
                $isAdmin = function_exists('isAdminUser') && isAdminUser($db, $collectedBy);
                $openShift = function_exists('requireActiveOpenShift')
                    ? requireActiveOpenShift($db, $shiftSessionId, $collectedBy)
                    : null;
                if (!$openShift && !$isAdmin) {
                    http_response_code(403);
                    echo json_encode(['error' => 'Active shift required: Please start your shift before collecting final bill cash.']);
                    return;
                }
                if ($openShift) {
                    $shiftSessionId = (int)$openShift['id'];
                    if (!$collectedBy) $collectedBy = (int)$openShift['user_id'];
                }
            }

            $pStmt = $db->prepare("SELECT id, mr_no, ipd_no, name, surname FROM patients WHERE id = ?");
            $pStmt->execute([$patientId]);
            $pat = $pStmt->fetch();
            if (!$pat) {
                http_response_code(404);
                echo json_encode(['error' => 'Patient not found']);
                return;
            }

            $subtotal = 0.0;
            $cleanItems = [];
            foreach ($rows as $idx => $r) {
                $desc = trim($r['description'] ?? '');
                $rate = max(0.0, (float)($r['rate'] ?? 0));
                $qty = max(0, (int)($r['quantity'] ?? 0));
                $amount = isset($r['amount']) && (float)$r['amount'] > 0
                    ? (float)$r['amount']
                    : ($rate * ($qty > 0 ? $qty : ($rate > 0 ? 1 : 0)));
                if ($desc !== '' && $amount > 0) {
                    $effQty = $qty > 0 ? $qty : 1;
                    $effRate = $rate > 0 ? $rate : $amount;
                    $subtotal += $amount;
                    $cleanItems[] = [
                        'description' => $desc,
                        'rate' => $effRate,
                        'quantity' => $effQty,
                        'amount' => $amount,
                        'sort_order' => $idx + 1,
                    ];
                }
            }

            if (empty($cleanItems)) {
                http_response_code(400);
                echo json_encode(['error' => 'Please enter at least one non-zero charge item']);
                return;
            }

            $netTotal = max(0.0, $subtotal - $discount);

            $advApplied = 0.0;
            $availableAdvances = 0.0;
            if ($applyAdvances) {
                $advStmt = $db->prepare("
                    SELECT id, invoice_no, paid_amount
                    FROM invoices
                    WHERE patient_id = ? AND invoice_no LIKE 'ADV-%' AND COALESCE(notes, '') NOT LIKE '%[Applied%'
                ");
                $advStmt->execute([$patientId]);
                $advList = $advStmt->fetchAll();
                foreach ($advList as $a) {
                    $availableAdvances += (float)$a['paid_amount'];
                }
                $advApplied = $availableAdvances;
            }

            $totalPaidCredited = $advApplied + $cashReceivedNow;
            $refundAmount = max(0.0, $totalPaidCredited - $netTotal);
            $effectivePaid = min($netTotal, $totalPaidCredited);

            if ($effectivePaid >= $netTotal) {
                $payStatus = 'Paid';
            } elseif ($effectivePaid > 0) {
                $payStatus = 'Partial';
            } else {
                $payStatus = 'Unpaid';
            }

            $year = date('Y');
            $invoiceNo = sprintf("BILL-%s-%04d", $year, rand(1000, 9999));

            $invStmt = $db->prepare("
                INSERT INTO invoices (
                    invoice_no, patient_id, admission_id, room_label, consultant_label, bill_type,
                    subtotal, discount, tax, total_amount, advance_deducted, paid_amount, refund_amount,
                    payment_status, payment_method, notes, shift_session_id, collected_by
                ) VALUES (?, ?, ?, ?, ?, 'Hospital28', ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ");
            $invStmt->execute([
                $invoiceNo, $patientId, $admissionId, $roomLabel, $consultantLabel,
                $subtotal, $discount, $netTotal, $advApplied, $effectivePaid, $refundAmount,
                $payStatus, $paymentMethod, $notes ?: 'SEHAT Hospital 28-Item Bill',
                $shiftSessionId, $collectedBy
            ]);
            $newId = (int)$db->lastInsertId();

            $itemStmt = $db->prepare("
                INSERT INTO invoice_items (invoice_id, item_type, item_description, unit_price, quantity, total_price, sort_order)
                VALUES (?, 'Other', ?, ?, ?, ?, ?)
            ");
            foreach ($cleanItems as $ci) {
                $itemStmt->execute([
                    $newId,
                    $ci['description'],
                    $ci['rate'],
                    $ci['quantity'],
                    $ci['amount'],
                    $ci['sort_order'],
                ]);
            }

            // Mark applied advances so they aren't double-counted
            if ($applyAdvances && $availableAdvances > 0) {
                $db->prepare("
                    UPDATE invoices
                    SET notes = COALESCE(notes, '') || ' [Applied to ' || ? || ']'
                    WHERE patient_id = ? AND invoice_no LIKE 'ADV-%' AND COALESCE(notes, '') NOT LIKE '%[Applied%'
                ")->execute([$invoiceNo, $patientId]);
            }

            // Log cash received now into active shift cash_ledger
            if ($cashReceivedNow > 0 && function_exists('recordCashLedgerEntry')) {
                $patLabel = trim("{$pat['name']} {$pat['surname']}");
                $patRef = !empty($pat['ipd_no']) ? $pat['ipd_no'] : $pat['mr_no'];
                recordCashLedgerEntry(
                    $db,
                    $shiftSessionId,
                    $collectedBy,
                    $patientId,
                    $newId,
                    'Payment',
                    'IN',
                    $cashReceivedNow,
                    $paymentMethod,
                    "Hospital Bill {$invoiceNo} — {$patLabel} ({$patRef})",
                    $invoiceNo
                );
            }

            // Fetch full saved invoice with items
            $savedStmt = $db->prepare("
                SELECT i.*, p.mr_no, p.ipd_no, p.prefix, p.name as patient_name, p.surname as patient_surname, p.phone as patient_phone
                FROM invoices i JOIN patients p ON i.patient_id = p.id
                WHERE i.id = ?
            ");
            $savedStmt->execute([$newId]);
            $savedInv = $savedStmt->fetch();
            $itStmt = $db->prepare("SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY sort_order ASC, id ASC");
            $itStmt->execute([$newId]);
            $savedInv['items'] = $itStmt->fetchAll();

            http_response_code(201);
            echo json_encode([
                'success' => true,
                'message' => "Hospital Bill {$invoiceNo} saved (Total Rs. " . number_format($netTotal, 0) . ").",
                'invoice' => $savedInv,
            ]);
            return;
        }

        // Create Manual Invoice: POST /api/billing/invoices
        $patientId = (int)($data['patient_id'] ?? 0);
        $items = $data['items'] ?? [];
        $notes = trim($data['notes'] ?? '');

        if (!$patientId || empty($items)) {
            http_response_code(400);
            echo json_encode(['error' => 'patient_id and items array are required']);
            return;
        }

        $subtotal = 0.0;
        foreach ($items as $item) {
            $subtotal += ((float)($item['unit_price'] ?? 0)) * ((int)($item['quantity'] ?? 1));
        }

        $year = date('Y');
        $invoiceNo = sprintf("INV-%s-%04d", $year, rand(1000, 9999));

        $stmt = $db->prepare("
            INSERT INTO invoices (invoice_no, patient_id, subtotal, discount, tax, total_amount, paid_amount, payment_status, notes)
            VALUES (?, ?, ?, 0.00, 0.00, ?, 0.00, 'Unpaid', ?)
        ");
        $stmt->execute([$invoiceNo, $patientId, $subtotal, $subtotal, $notes]);
        $newId = (int)$db->lastInsertId();

        $itemStmt = $db->prepare("
            INSERT INTO invoice_items (invoice_id, item_type, item_description, unit_price, quantity, total_price)
            VALUES (?, ?, ?, ?, ?, ?)
        ");
        foreach ($items as $item) {
            $price = (float)($item['unit_price'] ?? 0);
            $qty = (int)($item['quantity'] ?? 1);
            $total = $price * $qty;
            $itemStmt->execute([
                $newId,
                $item['item_type'] ?? 'Other',
                $item['item_description'] ?? 'Hospital Service',
                $price,
                $qty,
                $total
            ]);
        }

        http_response_code(201);
        echo json_encode([
            'success' => true,
            'message' => "Invoice {$invoiceNo} created successfully",
            'invoice_id' => $newId,
            'invoice_no' => $invoiceNo,
            'total_amount' => $subtotal
        ]);
        return;
    }

    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
}
