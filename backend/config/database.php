<?php
/**
 * @file database.php
 * Production Database Connection Factory
 * Standard PDO with UTF-8 mb4, Strict Error Exceptions & Connection Pooling
 */

declare(strict_types=1);

namespace HambakTech\Config;

use PDO;
use PDOException;
use RuntimeException;

class DatabaseConfig
{
    private static ?PDO $connection = null;

    public static function resetConnection(): void
    {
        self::$connection = null;
    }

    public static function getConnection(): PDO
    {
        if (self::$connection !== null) {
            return self::$connection;
        }

        $config = require __DIR__ . '/config.php';
        $db = $config['database'];

        $dsn = sprintf(
            '%s:host=%s;port=%d;dbname=%s;charset=%s',
            $db['driver'],
            $db['host'],
            $db['port'],
            $db['database'],
            $db['charset']
        );

        $options = [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => true,
            PDO::MYSQL_ATTR_INIT_COMMAND => "SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci, sql_mode='STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION'",
            PDO::ATTR_TIMEOUT => 5,
        ];

        $maxAttempts = 3;
        $lastEx = null;
        for ($attempt = 1; $attempt <= $maxAttempts; $attempt++) {
            try {
                self::$connection = new PDO($dsn, $db['username'], $db['password'], $options);
                try {
                    self::$connection->exec("SET time_zone = '+00:00'");
                } catch (PDOException) {
                }
                return self::$connection;
            } catch (PDOException $e) {
                $lastEx = $e;
                $msg = strtolower($e->getMessage());
                $isConnExhaustion = str_contains($msg, '[1040]')
                    || str_contains($msg, '[1203]')
                    || str_contains($msg, 'too many connections')
                    || str_contains($msg, 'max_user_connections');
                if ($isConnExhaustion && $attempt < $maxAttempts) {
                    $delayUs = (150 * (2 ** ($attempt - 1)) + random_int(25, 125)) * 1000;
                    usleep(min(800000, $delayUs));
                    continue;
                }
                break;
            }
        }
        error_log('[HambakTech DB Connection Failed]: ' . ($lastEx ? $lastEx->getMessage() : 'unknown error'));
        throw new RuntimeException('Service temporarily unavailable. Please contact support if the issue persists.', 500, $lastEx);
    }
}
