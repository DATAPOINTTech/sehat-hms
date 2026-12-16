<?php
// backend/config/D1PDO.php

/**
 * Lightweight PDOStatement-compatible wrapper backed by Cloudflare D1 REST API results.
 */
class D1PDOStatement extends PDOStatement {
    private D1PDO $d1;
    private string $sql;
    private array $rows = [];
    private int $cursor = 0;
    private int $affectedRows = 0;
    private int $defaultFetchMode = PDO::FETCH_ASSOC;

    public function __construct(D1PDO $d1, string $sql = '', array $preloadedRows = [], int $affectedRows = 0) {
        $this->d1 = $d1;
        $this->sql = $sql;
        $this->rows = $preloadedRows;
        $this->affectedRows = $affectedRows;
        $this->cursor = 0;
    }

    public function execute(?array $params = null): bool {
        $res = $this->d1->executeRaw($this->sql, $params ?? []);
        $this->rows = $res['results'] ?? [];
        $this->affectedRows = (int)($res['meta']['changes'] ?? 0);
        $this->cursor = 0;
        return true;
    }

    public function setFetchMode(int $mode, mixed ...$args): bool {
        $this->defaultFetchMode = $mode;
        return true;
    }

    public function fetch(
        int $mode = PDO::FETCH_DEFAULT,
        int $cursorOrientation = PDO::FETCH_ORI_NEXT,
        int $cursorOffset = 0
    ): mixed {
        if ($this->cursor >= count($this->rows)) {
            return false;
        }
        $row = $this->rows[$this->cursor++];
        $effectiveMode = ($mode === PDO::FETCH_DEFAULT) ? $this->defaultFetchMode : $mode;

        if ($effectiveMode === PDO::FETCH_NUM) {
            return array_values($row);
        }
        if ($effectiveMode === PDO::FETCH_COLUMN) {
            $vals = array_values($row);
            return $vals[0] ?? false;
        }
        return $row;
    }

    public function fetchAll(int $mode = PDO::FETCH_DEFAULT, mixed ...$args): array {
        $effectiveMode = ($mode === PDO::FETCH_DEFAULT) ? $this->defaultFetchMode : $mode;
        $remaining = array_slice($this->rows, $this->cursor);
        $this->cursor = count($this->rows);

        if ($effectiveMode === PDO::FETCH_COLUMN) {
            $colIdx = isset($args[0]) ? (int)$args[0] : 0;
            return array_map(function ($row) use ($colIdx) {
                $vals = array_values($row);
                return $vals[$colIdx] ?? null;
            }, $remaining);
        }
        if ($effectiveMode === PDO::FETCH_NUM) {
            return array_map('array_values', $remaining);
        }
        return $remaining;
    }

    public function fetchColumn(int $column = 0): mixed {
        if ($this->cursor >= count($this->rows)) {
            return false;
        }
        $row = $this->rows[$this->cursor++];
        $vals = array_values($row);
        return array_key_exists($column, $vals) ? $vals[$column] : false;
    }

    public function rowCount(): int {
        return $this->affectedRows > 0 ? $this->affectedRows : count($this->rows);
    }
}

/**
 * PDO-compatible adapter for Cloudflare D1 SQLite over HTTPS REST API.
 */
class D1PDO extends PDO {
    private string $endpoint;
    private string $apiToken;
    private ?CurlHandle $ch = null;
    private string $lastId = '0';
    private bool $inTx = false;

    public function __construct(string $accountId, string $databaseId, string $apiToken) {
        // Initialize parent PDO struct in-memory without touching local disk
        parent::__construct('sqlite::memory:');
        $this->endpoint = "https://api.cloudflare.com/client/v4/accounts/{$accountId}/d1/database/{$databaseId}/query";
        $this->apiToken = $apiToken;
    }

    public function isD1(): bool {
        return true;
    }

    public function setAttribute(int $attribute, mixed $value): bool {
        return true;
    }

    public function beginTransaction(): bool {
        $this->inTx = true;
        return true;
    }

    public function commit(): bool {
        $this->inTx = false;
        return true;
    }

    public function rollBack(): bool {
        $this->inTx = false;
        return true;
    }

    public function inTransaction(): bool {
        return $this->inTx;
    }

    public function lastInsertId(?string $name = null): string|false {
        return $this->lastId;
    }

    public function prepare(string $query, array $options = []): PDOStatement|false {
        return new D1PDOStatement($this, $query);
    }

    public function query(string $query, ?int $fetchMode = null, mixed ...$fetchModeArgs): PDOStatement|false {
        $res = $this->executeRaw($query, []);
        $stmt = new D1PDOStatement($this, $query, $res['results'] ?? [], (int)($res['meta']['changes'] ?? 0));
        if ($fetchMode !== null) {
            $stmt->setFetchMode($fetchMode, ...$fetchModeArgs);
        }
        return $stmt;
    }

    public function exec(string $statement): int|false {
        $trimmed = trim($statement);
        if ($trimmed === '') {
            return 0;
        }
        // D1 rejects or does not need local SQLite WAL/FK file pragmas when batched
        if (preg_match('/^\s*PRAGMA\s+journal_mode\b/i', $trimmed)) {
            return 0;
        }
        $res = $this->executeRaw($trimmed, []);
        return (int)($res['meta']['changes'] ?? 0);
    }

    /**
     * Executes SQL (single or multi-statement when $params is empty) against Cloudflare D1.
     */
    public function executeRaw(string $sql, array $params = []): array {
        if ($this->ch === null) {
            $this->ch = curl_init($this->endpoint);
        }

        $payload = ['sql' => $sql];
        if (!empty($params)) {
            $payload['params'] = array_values(array_map(function ($v) {
                if (is_bool($v)) return $v ? 1 : 0;
                return $v;
            }, $params));
        }

        $curlOpts = [
            CURLOPT_URL => $this->endpoint,
            CURLOPT_POST => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $this->apiToken,
                'Content-Type: application/json',
            ],
            CURLOPT_POSTFIELDS => json_encode($payload),
            CURLOPT_TIMEOUT => 30,
        ];
        if (defined('CURLSSLOPT_NATIVE_CA') && defined('CURLOPT_SSL_OPTIONS')
            && empty(ini_get('curl.cainfo')) && empty(ini_get('openssl.cafile'))) {
            $curlOpts[CURLOPT_SSL_OPTIONS] = CURLSSLOPT_NATIVE_CA;
        }
        curl_setopt_array($this->ch, $curlOpts);

        $raw = curl_exec($this->ch);
        $httpCode = curl_getinfo($this->ch, CURLINFO_HTTP_CODE);
        $curlErr = curl_error($this->ch);

        if ($raw === false) {
            throw new PDOException("Cloudflare D1 network error: {$curlErr}");
        }

        $decoded = json_decode($raw, true);
        if (!is_array($decoded) || empty($decoded['success'])) {
            $errMsg = $decoded['errors'][0]['message'] ?? "HTTP {$httpCode}: {$raw}";
            throw new PDOException("Cloudflare D1 query error: {$errMsg}");
        }

        $resultsList = $decoded['result'] ?? [];
        $lastResult = !empty($resultsList) ? end($resultsList) : [];

        if (isset($lastResult['meta']['last_row_id']) && (int)$lastResult['meta']['last_row_id'] > 0) {
            $this->lastId = (string)$lastResult['meta']['last_row_id'];
        }

        return $lastResult;
    }
}
