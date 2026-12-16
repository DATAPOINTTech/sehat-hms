<?php
/**
 * Export application rows from the configured SQLite database as SQL INSERTs.
 * Run locally and keep the output private: it contains patient/staff data.
 */

$config = require __DIR__ . '/../../config/config.php';
$dbPath = $config['db_path'];
$outputPath = $argv[1] ?? '';

if ($outputPath === '') {
    fwrite(STDERR, "Usage: php scripts/export-sqlite.php <private-output-file.sql>\n");
    exit(2);
}
if (!is_file($dbPath)) {
    fwrite(STDERR, "SQLite database not found: {$dbPath}\nSet DB_PATH if your database is stored elsewhere.\n");
    exit(2);
}

$tables = [
    'doctors', 'patients', 'users', 'rooms', 'panels', 'shift_schedules',
    'appointments', 'doctor_queue', 'consultations', 'prescriptions',
    'lab_catalog', 'lab_orders', 'admissions', 'admission_room_stays',
    'invoices', 'invoice_items', 'shift_sessions', 'cash_ledger',
];

try {
    $db = new PDO('sqlite:' . $dbPath, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $db->exec('PRAGMA foreign_keys = ON');
    $violations = $db->query('PRAGMA foreign_key_check')->fetchAll(PDO::FETCH_ASSOC);
    if ($violations !== []) {
        fwrite(STDERR, "Export stopped: the SQLite database has foreign-key errors. Fix those before importing.\n");
        exit(1);
    }

    $sql = "-- Private data export. Load only into a new D1 database after applying migrations.\n";
    $sql .= "-- Generated at " . gmdate('c') . "\n\n";
    $rowCounts = [];

    foreach ($tables as $table) {
        $exists = $db->prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?");
        $exists->execute([$table]);
        if (!$exists->fetchColumn()) {
            continue;
        }

        $rows = $db->query('SELECT * FROM "' . $table . '"')->fetchAll(PDO::FETCH_ASSOC);
        $rowCounts[$table] = count($rows);
        foreach ($rows as $row) {
            $columns = array_keys($row);
            $quotedColumns = array_map(static fn(string $column): string => '"' . str_replace('"', '""', $column) . '"', $columns);
            $values = array_map(static function ($value) use ($db): string {
                if ($value === null) {
                    return 'NULL';
                }
                if (is_int($value) || is_float($value)) {
                    return (string)$value;
                }
                return $db->quote((string)$value);
            }, array_values($row));
            $sql .= 'INSERT INTO "' . $table . '" (' . implode(', ', $quotedColumns) . ') VALUES (' . implode(', ', $values) . ");\n";
        }
        $sql .= "\n";
    }

    if (file_put_contents($outputPath, $sql, LOCK_EX) === false) {
        throw new RuntimeException('Could not write the export file.');
    }

    fwrite(STDOUT, "Export created. Keep this file private and out of Git.\n");
    foreach ($rowCounts as $table => $count) {
        fwrite(STDOUT, sprintf("%-24s %d rows\n", $table, $count));
    }
    fwrite(STDOUT, "Output: {$outputPath}\n");
} catch (Throwable $error) {
    fwrite(STDERR, "Export failed: {$error->getMessage()}\n");
    exit(1);
}
