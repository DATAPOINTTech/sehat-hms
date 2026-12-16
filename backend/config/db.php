<?php
// backend/config/db.php

class Database {
    private static ?PDO $instance = null;
    private static bool $usingD1 = false;

    public static function isUsingD1(): bool {
        self::getConnection();
        return self::$usingD1;
    }

    public static function getConnection(): PDO {
        if (self::$instance === null) {
            $config = require __DIR__ . '/config.php';
            $d1 = $config['d1'] ?? [];
            $hasD1 = !empty($d1['account_id']) && !empty($d1['database_id']) && !empty($d1['api_token']);

            if ($hasD1) {
                require_once __DIR__ . '/D1PDO.php';
                self::$instance = new D1PDO($d1['account_id'], $d1['database_id'], $d1['api_token']);
                self::$usingD1 = true;

                // Fast 1-query check: only run full init/migrations if D1 is fresh or missing Phase 2 tables
                $readyCount = (int)self::$instance->query("
                    SELECT COUNT(*) FROM sqlite_master
                    WHERE type = 'table' AND name IN ('patients', 'users', 'panels', 'shift_sessions', 'shift_schedules', 'admission_room_stays')
                ")->fetchColumn();

                if ($readyCount < 6) {
                    require_once __DIR__ . '/../init_db.php';
                    $hasDoctorsTable = (int)self::$instance->query("
                        SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'doctors'
                    ")->fetchColumn();
                    if ($hasDoctorsTable === 0) {
                        initializeDatabase(self::$instance);
                    } else {
                        ensureUsersAndHR(self::$instance);
                        ensurePhase1Schema(self::$instance);
                        ensurePhase2Schema(self::$instance);
                    }
                }

                return self::$instance;
            }

            // Local SQLite fallback
            $dbPath = $config['db_path'];
            $dir = dirname($dbPath);
            if (!is_dir($dir)) {
                mkdir($dir, 0777, true);
            }

            $needsInit = !file_exists($dbPath) || filesize($dbPath) === 0;

            self::$instance = new PDO("sqlite:" . $dbPath);
            self::$instance->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
            self::$instance->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
            self::$instance->exec("PRAGMA foreign_keys = ON;");
            self::$instance->exec("PRAGMA journal_mode = WAL;");

            require_once __DIR__ . '/../init_db.php';
            if ($needsInit) {
                initializeDatabase(self::$instance);
            } else {
                ensureUsersAndHR(self::$instance);
            }

            self::$instance->exec("
                CREATE TABLE IF NOT EXISTS shift_sessions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL,
                    shift_type TEXT NOT NULL DEFAULT 'Morning',
                    is_overtime INTEGER NOT NULL DEFAULT 0,
                    overtime_hours REAL NOT NULL DEFAULT 0.0,
                    overtime_reason TEXT DEFAULT '',
                    opening_cash REAL NOT NULL DEFAULT 0.0,
                    expected_cash REAL NOT NULL DEFAULT 0.0,
                    actual_cash REAL,
                    discrepancy REAL,
                    handover_to_name TEXT DEFAULT '',
                    closing_notes TEXT DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'Open',
                    started_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    ended_at TEXT,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );
            ");

            ensurePhase1Schema(self::$instance);
            ensurePhase2Schema(self::$instance);
        }

        return self::$instance;
    }
}
