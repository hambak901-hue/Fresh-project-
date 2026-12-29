<?php
/**
 * @file Database.php
 * Thread-safe Database singleton with financial transaction control & row locking
 */

declare(strict_types=1);

namespace HambakTech\Core;

use PDO;
use PDOStatement;
use Throwable;
use HambakTech\Config\DatabaseConfig;

class Database
{
    private static ?Database $instance = null;
    private PDO $pdo;

    private function __construct()
    {
        $this->pdo = DatabaseConfig::getConnection();
    }

    public static function getInstance(): self
    {
        if (self::$instance === null) {
            self::$instance = new self();
        }
        return self::$instance;
    }

    public function getPdo(): PDO
    {
        return $this->pdo;
    }

    /**
     * Re-establish the PDO connection cleanly (e.g. after long cURL downloads exceed MySQL wait_timeout).
     */
    public function reconnect(): void
    {
        DatabaseConfig::resetConnection();
        $this->pdo = DatabaseConfig::getConnection();
    }

    /**
     * Verify connection liveness and reconnect transparently if idle MySQL socket closed.
     */
    public function ensureConnected(): void
    {
        try {
            $this->pdo->query('SELECT 1');
        } catch (Throwable $e) {
            if (self::isDisconnectError($e)) {
                $this->reconnect();
                return;
            }
            throw $e;
        }
    }

    private static function isDisconnectError(Throwable $e): bool
    {
        $msg = strtolower($e->getMessage());
        return str_contains($msg, '2006')
            || str_contains($msg, '2013')
            || str_contains($msg, 'server has gone away')
            || str_contains($msg, 'lost connection')
            || str_contains($msg, 'broken pipe');
    }

    public function query(string $sql, array $params = []): PDOStatement
    {
        try {
            $stmt = $this->pdo->prepare($sql);
            $stmt->execute($params);
            return $stmt;
        } catch (Throwable $e) {
            if (!$this->pdo->inTransaction() && self::isDisconnectError($e)) {
                $this->reconnect();
                $stmt = $this->pdo->prepare($sql);
                $stmt->execute($params);
                return $stmt;
            }
            throw $e;
        }
    }

    public function fetchOne(string $sql, array $params = []): ?array
    {
        $stmt = $this->query($sql, $params);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function fetchAll(string $sql, array $params = []): array
    {
        $stmt = $this->query($sql, $params);
        return $stmt->fetchAll();
    }

    public function execute(string $sql, array $params = []): int
    {
        try {
            $stmt = $this->pdo->prepare($sql);
            $stmt->execute($params);
            return $stmt->rowCount();
        } catch (Throwable $e) {
            if (!$this->pdo->inTransaction() && self::isDisconnectError($e)) {
                $this->reconnect();
                $stmt = $this->pdo->prepare($sql);
                $stmt->execute($params);
                return $stmt->rowCount();
            }
            throw $e;
        }
    }

    public function lastInsertId(): string
    {
        return $this->pdo->lastInsertId();
    }

    /**
     * Executes a callback within an isolated ACID database transaction.
     * Automatically handles rollback on exception and commit on success.
     */
    public function withTransaction(callable $callback): mixed
    {
        if ($this->pdo->inTransaction()) {
            return $callback($this);
        }

        $this->pdo->beginTransaction();
        try {
            $result = $callback($this);
            $this->pdo->commit();
            return $result;
        } catch (Throwable $e) {
            if ($this->pdo->inTransaction()) {
                $this->pdo->rollBack();
            }
            throw $e;
        }
    }

    /**
     * Locks a user's wallet row using SELECT ... FOR UPDATE.
     * Guarantees strict serialization and prevents race-condition double spending.
     */
    public function lockWalletForUpdate(string $userId): ?array
    {
        $stmt = $this->pdo->prepare(
            'SELECT id, user_id, balance, currency, ledger_version, status 
             FROM wallets 
             WHERE user_id = :user_id 
             FOR UPDATE'
        );
        $stmt->execute(['user_id' => $userId]);
        $wallet = $stmt->fetch();
        return $wallet ?: null;
    }
}
