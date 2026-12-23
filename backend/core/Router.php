<?php
/**
 * @file Router.php
 * High-performance RESTful Router for HambakTech Enterprise Portal
 */

declare(strict_types=1);

namespace HambakTech\Core;

use Throwable;

class Router
{
    private array $routes = [];
    private array $staticRoutes = [];

    public function get(string $pattern, callable|array $handler): self
    {
        return $this->addRoute('GET', $pattern, $handler);
    }

    public function post(string $pattern, callable|array $handler): self
    {
        return $this->addRoute('POST', $pattern, $handler);
    }

    public function put(string $pattern, callable|array $handler): self
    {
        return $this->addRoute('PUT', $pattern, $handler);
    }

    public function patch(string $pattern, callable|array $handler): self
    {
        return $this->addRoute('PATCH', $pattern, $handler);
    }

    public function delete(string $pattern, callable|array $handler): self
    {
        return $this->addRoute('DELETE', $pattern, $handler);
    }

    public function options(string $pattern, callable|array $handler): self
    {
        return $this->addRoute('OPTIONS', $pattern, $handler);
    }

    public function addRoute(string $method, string $pattern, callable|array $handler): self
    {
        $m = strtoupper($method);
        $cleanPattern = rtrim($pattern, '/') ?: '/';
        if (!str_contains($cleanPattern, ':')) {
            $this->staticRoutes[$m][$cleanPattern] = $handler;
            return $this;
        }
        $this->routes[] = [
            'method' => $m,
            'pattern' => $pattern,
            'regex' => $this->compilePattern($pattern),
            'handler' => $handler,
        ];
        return $this;
    }

    private function invokeHandler(callable|array $handler, Request $request, array $params): void
    {
        if (is_array($handler) && count($handler) === 2) {
            [$class, $method] = $handler;
            $instance = new $class();
            $instance->$method($request, $params);
            return;
        }
        if (is_callable($handler)) {
            $handler($request, $params);
        }
    }

    public function dispatch(Request $request): void
    {
        $requestMethod = $request->getMethod();
        $requestPath = rtrim($request->getPath(), '/') ?: '/';

        // Strip prefix if hosted under subdirectory like /backend/
        $prefix = '/backend';
        if (str_starts_with($requestPath, $prefix)) {
            $requestPath = substr($requestPath, strlen($prefix)) ?: '/';
        }

        // Automatic CORS pre-flight handling
        if ($requestMethod === 'OPTIONS') {
            Response::json(['status' => 'preflight_ok'], 200);
            return;
        }

        // Fast O(1) lookup for static routes (majority of the 1,150+ endpoints)
        $staticHandler = $this->staticRoutes[$requestMethod][$requestPath] ?? ($this->staticRoutes['ANY'][$requestPath] ?? null);
        if ($staticHandler !== null) {
            $request->setRouteParams([]);
            try {
                $this->invokeHandler($staticHandler, $request, []);
                return;
            } catch (Throwable $e) {
                error_log('[HambakTech Router Error]: ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
                Response::error(Security::ERR_PROVIDER_UNAVAILABLE, 500);
                return;
            }
        }

        foreach ($this->routes as $route) {
            if ($route['method'] !== $requestMethod && $route['method'] !== 'ANY') {
                continue;
            }

            if (preg_match($route['regex'], $requestPath, $matches)) {
                $params = array_filter($matches, '\is_string', ARRAY_FILTER_USE_KEY);
                $request->setRouteParams($params);
                try {
                    $this->invokeHandler($route['handler'], $request, $params);
                    return;
                } catch (Throwable $e) {
                    error_log('[HambakTech Router Error]: ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
                    Response::error(Security::ERR_PROVIDER_UNAVAILABLE, 500);
                    return;
                }
            }
        }

        Response::notFound(Security::ERR_NOT_FOUND);
    }

    private function compilePattern(string $pattern): string
    {
        $cleanPattern = rtrim($pattern, '/') ?: '/';
        $escaped = preg_replace('/\:([a-zA-Z0-9_]+)/', '(?P<$1>[^/]+)', $cleanPattern);
        return '#^' . $escaped . '$#';
    }
}
