/**
 * @file src/components/developer/DeveloperApiManualView.tsx
 * Editorial technical-manual documentation experience for the HAMBAK TECH Public Developer API.
 * Replaces the sparse endpoint card list inside the Developer Portal `docs` tab while preserving
 * all other portal tabs and backend API behavior untouched.
 */

import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FileJson2,
  FileText,
  Menu,
  Printer,
  Search,
  X,
} from 'lucide-react';
import {
  DEFAULT_BASE_URL,
  ENDPOINT_CATEGORIES,
  ENDPOINTS,
  ERROR_CODES,
  FAQ_ITEMS,
  MANUAL_SECTIONS,
  PLACEHOLDER_LIVE_KEY,
  PLACEHOLDER_SANDBOX_KEY,
  WEBHOOK_EVENTS,
  WEBHOOK_JS_VERIFY,
  WEBHOOK_PHP_VERIFY,
  WEBHOOK_RETRY_SCHEDULE,
  WEBHOOK_SAMPLE_PAYLOAD,
  buildCurlExample,
  buildCurlQuickstart,
  buildDownloadableOpenApiSpec,
  buildJsFullExample,
  buildPhpFullExample,
  generateManualHtml,
  generateManualMarkdown,
  type EndpointDoc,
  type GateStatus,
} from './apiManualData';

interface DeveloperApiManualViewProps {
  openapiSpec?: Record<string, any> | null;
  gateStatus: GateStatus;
}

function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(value).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="no-print inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      aria-label={copied ? 'Copied' : label}
    >
      {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
}

function InlineCopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(value).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="no-print inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      title="Copy full URL"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
      <span>{copied ? 'Copied' : 'Copy URL'}</span>
    </button>
  );
}

function CodeBlock({
  code,
  language,
  caption,
}: {
  code: string;
  language: string;
  caption?: string;
}) {
  return (
    <div className="rounded-xl overflow-hidden bg-slate-950 border border-slate-800/80 my-3">
      <div className="flex items-center justify-between gap-4 px-4 py-2 border-b border-slate-800/80 bg-slate-900/70">
        <span className="text-[11px] font-mono text-slate-400 truncate">
          {caption ? `${caption} · ${language}` : language}
        </span>
        <CopyButton value={code} />
      </div>
      <pre className="p-4 overflow-x-auto text-[12.5px] leading-relaxed font-mono text-slate-100">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function triggerBlobDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DeveloperApiManualView({ openapiSpec, gateStatus }: DeveloperApiManualViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeAnchor, setActiveAnchor] = useState('sec-1-overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);
  const [codeTab, setCodeTab] = useState<'curl' | 'php' | 'js'>('curl');
  const [webhookLang, setWebhookLang] = useState<'php' | 'js'>('php');

  const baseUrl = useMemo(() => {
    if (typeof window !== 'undefined' && window.location.origin.includes('hambaktech')) {
      return window.location.origin;
    }
    return DEFAULT_BASE_URL;
  }, []);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredSections = useMemo(() => {
    if (!normalizedQuery) return MANUAL_SECTIONS;
    return MANUAL_SECTIONS.filter(
      s =>
        s.title.toLowerCase().includes(normalizedQuery) ||
        `${s.number}. ${s.title}`.toLowerCase().includes(normalizedQuery)
    );
  }, [normalizedQuery]);

  const filteredEndpoints = useMemo(() => {
    if (!normalizedQuery) return ENDPOINTS;
    return ENDPOINTS.filter(ep => {
      const hay = [
        ep.name,
        ep.method,
        ep.path,
        ep.category,
        ep.scope,
        ep.summary,
        ep.description,
        ep.endpointKey,
        ...ep.fields.map(f => f.name),
        ...ep.errorCodes,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [normalizedQuery]);

  const endpointsByCategory = useMemo(() => {
    return ENDPOINT_CATEGORIES.map(category => ({
      category,
      items: filteredEndpoints.filter(ep => ep.category === category),
    })).filter(g => g.items.length > 0);
  }, [filteredEndpoints]);

  const filteredErrorCodes = useMemo(() => {
    if (!normalizedQuery) return ERROR_CODES;
    return ERROR_CODES.filter(err =>
      `${err.httpStatus} ${err.code} ${err.category} ${err.meaning} ${err.action}`
        .toLowerCase()
        .includes(normalizedQuery)
    );
  }, [normalizedQuery]);

  const jumpTo = (id: string) => {
    setActiveAnchor(id);
    setMobileNavOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const announceDownload = (text: string) => {
    setDownloadNotice(text);
    window.setTimeout(() => setDownloadNotice(null), 2600);
  };

  const handleDownloadHtml = () => {
    const html = generateManualHtml(baseUrl, gateStatus);
    triggerBlobDownload(html, 'hambak-api-documentation.html', 'text/html;charset=utf-8');
    announceDownload('Downloaded HTML technical manual.');
  };

  const handleDownloadMarkdown = () => {
    const md = generateManualMarkdown(baseUrl, gateStatus);
    triggerBlobDownload(md, 'hambak-api-documentation.md', 'text/markdown;charset=utf-8');
    announceDownload('Downloaded Markdown manual (.md).');
  };

  const handleDownloadOpenApi = () => {
    const spec = buildDownloadableOpenApiSpec(baseUrl, gateStatus, openapiSpec);
    triggerBlobDownload(JSON.stringify(spec, null, 2), 'openapi.json', 'application/json;charset=utf-8');
    announceDownload('Downloaded OpenAPI 3.1.0 specification (openapi.json).');
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const renderEndpointDoc = (ep: EndpointDoc) => {
    const fullUrl = `${baseUrl}${ep.path}`;
    const curl = buildCurlExample(ep, baseUrl);
    return (
      <article
        key={ep.id}
        id={ep.id}
        className="scroll-mt-6 py-8 border-b border-slate-200 dark:border-slate-800 last:border-b-0"
      >
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span>{ep.category}</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                ep.availability === 'sandbox_and_production'
                  ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                  : 'text-amber-700 dark:text-amber-400 font-medium'
              }
            >
              {ep.statusLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{ep.rateLimitRpm} rpm</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">Max {Math.round(ep.maxPayloadBytes / 1024)} KB</span>
          </div>

          <h3 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
            {ep.name}
          </h3>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="font-mono text-[13.5px] break-all">
              <span
                className={
                  ep.method === 'POST'
                    ? 'font-bold text-emerald-700 dark:text-emerald-400 mr-2'
                    : 'font-bold text-blue-700 dark:text-blue-400 mr-2'
                }
              >
                {ep.method}
              </span>
              <span className="text-slate-800 dark:text-slate-100">{fullUrl}</span>
            </div>
            <InlineCopyButton value={fullUrl} />
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400 pt-0.5">
            <span>
              Auth:{' '}
              <strong className="font-medium text-slate-700 dark:text-slate-300">
                {ep.authRequired ? 'Required (X-Api-Key or Bearer hbk_*)' : 'Public (no key required)'}
              </strong>
            </span>
            <span aria-hidden="true" className="mx-2">·</span>
            <span>
              Scope: <code className="font-mono text-slate-700 dark:text-slate-300">{ep.scope}</code>
            </span>
            {ep.linkedServiceCode && (
              <>
                <span aria-hidden="true" className="mx-2">·</span>
                <span>
                  Billing code:{' '}
                  <code className="font-mono text-slate-700 dark:text-slate-300">{ep.linkedServiceCode}</code>
                </span>
              </>
            )}
          </div>
        </div>

        <p className="mt-4 text-[14.5px] leading-relaxed text-slate-700 dark:text-slate-300">
          {ep.description}
        </p>

        {/* Parameters as readable editorial definition list */}
        <div className="mt-6">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-white mb-2">
            Parameters &amp; Validation Rules
          </h4>
          {ep.fields.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No query, path, or body parameters required.
            </p>
          ) : (
            <dl className="border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
              {ep.fields.map(field => (
                <div key={`${field.location}-${field.name}`} className="py-3 grid grid-cols-1 sm:grid-cols-[220px_minmax(0,1fr)] gap-1.5 sm:gap-4">
                  <dt className="space-y-0.5">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <code className="font-mono text-[13px] font-semibold text-slate-900 dark:text-white">
                        {field.name}
                      </code>
                      <span
                        className={
                          field.required
                            ? 'text-[11px] font-semibold text-red-700 dark:text-red-400'
                            : 'text-[11px] font-medium text-slate-500 dark:text-slate-400'
                        }
                      >
                        {field.required ? 'required' : 'optional'}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-slate-500 dark:text-slate-400 font-mono">
                      {field.location} · {field.type}
                    </div>
                  </dt>
                  <dd className="text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-300 space-y-1">
                    <p>{field.description}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Validation: {field.validationRule}
                      {field.acceptedValues && (
                        <>
                          {' '}· Accepted values:{' '}
                          <code className="font-mono text-slate-700 dark:text-slate-300">{field.acceptedValues}</code>
                        </>
                      )}
                    </p>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        {/* Request JSON */}
        {ep.requestExample && (
          <div className="mt-6">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
              JSON Request Example
            </h4>
            <CodeBlock
              code={JSON.stringify(ep.requestExample, null, 2)}
              language="json"
              caption="Request body"
            />
          </div>
        )}

        {/* Sandbox Success */}
        <div className="mt-6">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
            JSON Success Response (Sandbox)
          </h4>
          <CodeBlock
            code={JSON.stringify(ep.sandboxSuccessExample, null, 2)}
            language="json"
            caption="HTTP 200 OK · sandbox"
          />
        </div>

        {/* Live Success format when distinct */}
        {ep.liveSuccessExample && (
          <div className="mt-5">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
              JSON Success Response (Live Production Format)
            </h4>
            <CodeBlock
              code={JSON.stringify(ep.liveSuccessExample, null, 2)}
              language="json"
              caption="HTTP 200 OK · live format (illustrative placeholders)"
            />
          </div>
        )}

        {/* Operational notes as clean key-value prose */}
        <dl className="mt-6 border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80 text-[13.5px]">
          <div className="py-2.5 grid grid-cols-1 sm:grid-cols-[170px_minmax(0,1fr)] gap-1 sm:gap-4">
            <dt className="font-semibold text-slate-900 dark:text-white">Pending behavior</dt>
            <dd className="text-slate-700 dark:text-slate-300 leading-relaxed">{ep.pendingNote}</dd>
          </div>
          <div className="py-2.5 grid grid-cols-1 sm:grid-cols-[170px_minmax(0,1fr)] gap-1 sm:gap-4">
            <dt className="font-semibold text-slate-900 dark:text-white">Processing method</dt>
            <dd className="text-slate-700 dark:text-slate-300 leading-relaxed">{ep.processingMethod}</dd>
          </div>
          <div className="py-2.5 grid grid-cols-1 sm:grid-cols-[170px_minmax(0,1fr)] gap-1 sm:gap-4">
            <dt className="font-semibold text-slate-900 dark:text-white">Pricing &amp; billing</dt>
            <dd className="text-slate-700 dark:text-slate-300 leading-relaxed">{ep.billingBehavior}</dd>
          </div>
          <div className="py-2.5 grid grid-cols-1 sm:grid-cols-[170px_minmax(0,1fr)] gap-1 sm:gap-4">
            <dt className="font-semibold text-slate-900 dark:text-white">Status checking</dt>
            <dd className="text-slate-700 dark:text-slate-300 leading-relaxed">{ep.statusCheckingNote}</dd>
          </div>
          <div className="py-2.5 grid grid-cols-1 sm:grid-cols-[170px_minmax(0,1fr)] gap-1 sm:gap-4">
            <dt className="font-semibold text-slate-900 dark:text-white">Returned result fields</dt>
            <dd className="text-slate-700 dark:text-slate-300 leading-relaxed">{ep.resultFieldsNote}</dd>
          </div>
        </dl>

        {/* Failed response */}
        <div className="mt-6">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
            JSON Failed Response &amp; Error Codes
          </h4>
          <CodeBlock
            code={JSON.stringify(ep.failedExample, null, 2)}
            language="json"
            caption="Error response"
          />
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Possible error codes:{' '}
            {ep.errorCodes.map((code, idx) => (
              <React.Fragment key={code}>
                <code className="font-mono text-slate-800 dark:text-slate-200">{code}</code>
                {idx < ep.errorCodes.length - 1 ? ', ' : ''}
              </React.Fragment>
            ))}
          </p>
        </div>

        {/* Working cURL example */}
        <div className="mt-6">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-white">cURL Example</h4>
          <CodeBlock code={curl} language="bash" caption={`${ep.method} ${ep.path}`} />
        </div>
      </article>
    );
  };

  const sidebarContent = (
    <div className="space-y-5">
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder="Search manual or endpoints…"
          aria-label="Search API documentation"
          className="w-full pl-8 pr-8 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Guide links (1-6) */}
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2 px-2">
          Guide
        </div>
        <ul className="space-y-0.5">
          {filteredSections
            .filter(s => s.group === 'guide')
            .map(s => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => jumpTo(s.id)}
                  className={`w-full text-left px-2 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${
                    activeAnchor === s.id
                      ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  {s.number}. {s.title}
                </button>
              </li>
            ))}
        </ul>
      </div>

      {/* Endpoints grouped by category */}
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2 px-2">
          Endpoints ({filteredEndpoints.length})
        </div>
        {endpointsByCategory.length === 0 ? (
          <p className="px-2 text-xs text-slate-500">No matching endpoints.</p>
        ) : (
          <div className="space-y-3">
            {endpointsByCategory.map(group => (
              <div key={group.category}>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 px-2 mb-1">
                  {group.category}
                </div>
                <ul className="space-y-0.5">
                  {group.items.map(ep => (
                    <li key={ep.id}>
                      <button
                        type="button"
                        onClick={() => jumpTo(ep.id)}
                        className={`w-full text-left px-2 py-1 rounded-md text-[11.5px] font-mono flex items-center gap-1.5 transition-colors cursor-pointer ${
                          activeAnchor === ep.id
                            ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <span
                          className={
                            ep.method === 'POST'
                              ? 'text-[10px] font-bold text-emerald-700 dark:text-emerald-400 shrink-0 w-8'
                              : 'text-[10px] font-bold text-blue-700 dark:text-blue-400 shrink-0 w-8'
                          }
                        >
                          {ep.method}
                        </span>
                        <span className="truncate">{ep.path.replace('/api/v1/public', '')}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Reference links (7-18) */}
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2 px-2">
          Reference
        </div>
        <ul className="space-y-0.5">
          {filteredSections
            .filter(s => s.group === 'reference')
            .map(s => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => jumpTo(s.id)}
                  className={`w-full text-left px-2 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${
                    activeAnchor === s.id
                      ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  {s.number}. {s.title}
                </button>
              </li>
            ))}
        </ul>
      </div>
    </div>
  );

  return (
    <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl print-only-area">
      {/* Manual Header & Download Bar */}
      <div className="px-5 sm:px-8 py-6 border-b border-slate-200 dark:border-slate-800 flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>HAMBAK TECH Public API</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">Version 1.2.0</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">OpenAPI 3.1.0</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{ENDPOINTS.length} endpoints</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Developer API Technical Manual
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Complete integration guide for approved HAMBAK Public API endpoints, authentication, request/response formats, error handling, webhooks, pricing, and security controls.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setMobileNavOpen(prev => !prev)}
            className="no-print lg:hidden inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Menu className="w-4 h-4" />
            <span>{mobileNavOpen ? 'Hide Contents' : 'Table of Contents'}</span>
          </button>
        </div>

        {/* Download Toolbar: Human-readable & Machine-readable formats */}
        <div className="no-print flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={handleDownloadHtml}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-medium hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download HTML</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadMarkdown}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Download Markdown</span>
          </button>
          <button
            type="button"
            onClick={handlePrintPdf}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print / Save PDF</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadOpenApi}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-500/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileJson2 className="w-3.5 h-3.5" />
            <span>Download openapi.json</span>
          </button>
          {downloadNotice && (
            <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium ml-1">
              {downloadNotice}
            </span>
          )}
        </div>
      </div>

      {/* Mobile collapsible Table of Contents */}
      {mobileNavOpen && (
        <div className="no-print lg:hidden p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50">
          {sidebarContent}
        </div>
      )}

      {/* Main Two-Column Reading Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)]">
        {/* Sticky Left Navigation Rail */}
        <aside className="no-print hidden lg:block border-r border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-5">
          <div className="sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto pr-1">
            {sidebarContent}
          </div>
        </aside>

        {/* Main Editorial Reading Column */}
        <main className="px-5 sm:px-10 py-8 lg:py-10 min-w-0">
          <div className="max-w-[78ch] space-y-12 text-[14.5px] leading-relaxed text-slate-700 dark:text-slate-300">
            {/* Section 1 */}
            <section id="sec-1-overview" className="scroll-mt-6 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                1. API Introduction and Overview
              </h2>
              <p>
                The HAMBAK TECH Public API Gateway provides a structured REST/JSON interface for approved external applications to integrate core Nigerian digital services directly into their own websites, mobile apps, or back-office platforms.
              </p>
              <p>
                Sixteen endpoints are genuinely implemented and documented in this manual across eight categories: gateway health, catalogue and developer pricing, account quota and transaction tracking/receipts, telecom airtime and data plans, cable TV and electricity utility bills, WAEC/NECO/JAMB exam PINs, masked NIN/BVN verification, and read-only printing categories.
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Current gateway posture:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {gateStatus.customer_api_access_enabled ? 'Enabled' : 'Pre-launch (disabled by CEO gate)'}
                </strong>{' '}
                · Live wallet billing:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {gateStatus.live_wallet_billing_enabled ? 'Enabled' : 'Locked (sandbox simulation only)'}
                </strong>{' '}
                · Internal Admin API Governance remains strictly separate from this customer manual.
              </p>
            </section>

            {/* Section 2 */}
            <section id="sec-2-auth" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                2. Authentication and API Key Usage
              </h2>
              <p>
                Every endpoint except <code className="font-mono text-slate-900 dark:text-slate-100">GET /api/v1/public/health</code> requires an active consumer API key generated in the <strong>Apps &amp; API Keys</strong> tab. Standard human login JWTs are strictly rejected on all public API routes.
              </p>
              <dl className="border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                <div className="py-3 grid grid-cols-1 sm:grid-cols-[190px_minmax(0,1fr)] gap-1 sm:gap-4">
                  <dt className="font-semibold text-slate-900 dark:text-white">X-Api-Key (recommended)</dt>
                  <dd>
                    <code className="font-mono text-[13px] text-slate-800 dark:text-slate-200">
                      X-Api-Key: {PLACEHOLDER_SANDBOX_KEY}
                    </code>
                  </dd>
                </div>
                <div className="py-3 grid grid-cols-1 sm:grid-cols-[190px_minmax(0,1fr)] gap-1 sm:gap-4">
                  <dt className="font-semibold text-slate-900 dark:text-white">Bearer header</dt>
                  <dd>
                    <code className="font-mono text-[13px] text-slate-800 dark:text-slate-200">
                      Authorization: Bearer {PLACEHOLDER_SANDBOX_KEY}
                    </code>
                  </dd>
                </div>
                <div className="py-3 grid grid-cols-1 sm:grid-cols-[190px_minmax(0,1fr)] gap-1 sm:gap-4">
                  <dt className="font-semibold text-slate-900 dark:text-white">Sandbox prefix</dt>
                  <dd>
                    <code className="font-mono text-[13px]">hbk_test_*</code> — isolated to simulated dry runs with zero wallet charges.
                  </dd>
                </div>
                <div className="py-3 grid grid-cols-1 sm:grid-cols-[190px_minmax(0,1fr)] gap-1 sm:gap-4">
                  <dt className="font-semibold text-slate-900 dark:text-white">Production prefix</dt>
                  <dd>
                    <code className="font-mono text-[13px]">hbk_live_*</code> — requires CEO app approval, open gateway gate, and enabled live billing.
                  </dd>
                </div>
              </dl>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                API keys are shown exactly once at creation and stored server-side solely as SHA-256 digests. Store secrets in server-side environment variables only; never expose <code className="font-mono">{PLACEHOLDER_LIVE_KEY.slice(0, 9)}*</code> keys in frontend JavaScript or mobile bundles.
              </p>
            </section>

            {/* Section 3 */}
            <section id="sec-3-quickstart" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                3. Getting Started — First API Request
              </h2>
              <p>
                Follow these three commands to verify gateway availability, inspect your account quota, and execute a safe sandbox airtime request without touching your wallet balance.
              </p>
              <CodeBlock code={buildCurlQuickstart(baseUrl)} language="bash" caption="Quickstart workflow" />
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Note: Replace <code className="font-mono">{PLACEHOLDER_SANDBOX_KEY}</code> with a real sandbox key issued from <strong>Apps &amp; API Keys</strong>. When the gateway gate is closed, Step 1 returns <code className="font-mono">200 OK</code> and Steps 2–3 return <code className="font-mono">403 PUBLIC_API_DISABLED</code>.
              </p>
            </section>

            {/* Section 4 */}
            <section id="sec-4-base-url" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                4. Base URL and API Version
              </h2>
              <p>
                All consumer endpoints share one versioned prefix. Sandbox and production traffic are isolated strictly by your API key prefix (<code className="font-mono">hbk_test_*</code> vs <code className="font-mono">hbk_live_*</code>), not by a separate hostname.
              </p>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-4 py-3">
                <code className="font-mono text-sm font-semibold text-slate-900 dark:text-white break-all">
                  {baseUrl}/api/v1/public
                </code>
                <InlineCopyButton value={`${baseUrl}/api/v1/public`} />
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                You may optionally send <code className="font-mono">X-Api-Environment: sandbox</code> or <code className="font-mono">production</code>. Supplying a header that contradicts your key prefix fails closed with <code className="font-mono">403 ENVIRONMENT_MISMATCH</code>.
              </p>
            </section>

            {/* Section 5 */}
            <section id="sec-5-format" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                5. General Request and Response Format
              </h2>
              <ul className="space-y-2 list-disc pl-5">
                <li>
                  All POST endpoints accept <code className="font-mono">Content-Type: application/json</code> and require a unique <code className="font-mono">Idempotency-Key</code> header (1–120 characters; <code className="font-mono">body.idempotency_key</code> is accepted as a fallback).
                </li>
                <li>
                  Every response includes the <code className="font-mono">X-Request-Id</code> header and echoes <code className="font-mono">request_id</code> (<code className="font-mono">preq_*</code>) inside the JSON body for correlation and support debugging.
                </li>
                <li>
                  Success responses include <code className="font-mono">success: true</code> and <code className="font-mono">idempotent_replay</code> (boolean). Transactional POST responses also return <code className="font-mono">environment</code>, <code className="font-mono">billing_mode</code>, <code className="font-mono">charged_amount_ngn</code>, and <code className="font-mono">wallet_transaction_id</code>.
                </li>
                <li>
                  Internal provider names, failover flags, and wholesale costs are stripped before returning any payload. Sensitive phone numbers, smartcards, NINs, and BVNs are masked in API responses.
                </li>
              </ul>
            </section>

            {/* Section 6 */}
            <section id="sec-6-endpoint-guide" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                6. Endpoint Guide
              </h2>
              <p>
                Quick index of all {ENDPOINTS.length} genuinely implemented Public API endpoints. Click any entry to jump straight to its full field specification, examples, and error codes.
              </p>
              <div className="border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
                {ENDPOINTS.map(ep => (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => jumpTo(ep.id)}
                    className="w-full text-left py-3 px-2 -mx-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-900/70 transition-colors flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-[13px] truncate">
                        <span
                          className={
                            ep.method === 'POST'
                              ? 'font-bold text-emerald-700 dark:text-emerald-400 mr-2'
                              : 'font-bold text-blue-700 dark:text-blue-400 mr-2'
                          }
                        >
                          {ep.method}
                        </span>
                        <span className="text-slate-900 dark:text-white">{ep.path}</span>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{ep.name}</div>
                    </div>
                    <div className="text-[11.5px] text-slate-500 dark:text-slate-400 shrink-0 flex flex-wrap items-center gap-x-2">
                      <span
                        className={
                          ep.availability === 'sandbox_and_production'
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-amber-700 dark:text-amber-400 font-medium'
                        }
                      >
                        {ep.availability === 'sandbox_and_production' ? 'Sandbox + Prod' : 'Sandbox (Prod gated)'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{ep.scope.split(' ')[0]}</span>
                    </div>
                  </button>
                ))}
              </div>
            </section>

            {/* Section 7 */}
            <section id="sec-7-services" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                7. Individual Service Documentation
              </h2>
              <p className="text-slate-600 dark:text-slate-400">
                Detailed reference for every single endpoint implemented on HAMBAK&apos;s Public API Gateway. Placeholder values are used throughout — never real customer records or live credentials.
              </p>
              {filteredEndpoints.length === 0 ? (
                <p className="py-6 text-sm text-slate-500">
                  No endpoints match your search query &ldquo;{searchQuery}&rdquo;.
                </p>
              ) : (
                <div>{filteredEndpoints.map(renderEndpointDoc)}</div>
              )}
            </section>

            {/* Section 8 */}
            <section id="sec-8-request-examples" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                8. JSON Request Examples
              </h2>
              <p>
                Every mutating endpoint accepts a compact JSON body paired with a unique <code className="font-mono">Idempotency-Key</code> header. Always fetch live identifiers (<code className="font-mono">plan_code</code> and <code className="font-mono">package_code</code>) from the catalogue endpoints rather than hardcoding stale SKUs.
              </p>
              <CodeBlock
                code={JSON.stringify(
                  {
                    telecom_airtime: { network: 'MTN', phone: '08012345678', amount_ngn: 200 },
                    telecom_data: { network: 'MTN', phone: '08012345678', plan_code: 'MTN-1GB-30D' },
                    cable_tv: { provider: 'DSTV', smartcard_number: '1234567890', package_code: 'DSTV-COMPACT', phone: '08012345678' },
                    electricity: { disco: 'IKEDC', meter_number: '45012345678', meter_type: 'prepaid', amount_ngn: 2000 },
                    exam_pin: { exam_body: 'NECO', quantity: 1 },
                    nin_verify: { nin: '12345678901' },
                    bvn_verify: { bvn: '22345678901' },
                  },
                  null,
                  2
                )}
                language="json"
                caption="All 7 POST request bodies at a glance"
              />
            </section>

            {/* Section 9 */}
            <section id="sec-9-success-responses" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                9. JSON Success Responses
              </h2>
              <p>
                Successful requests return HTTP <code className="font-mono">200 OK</code> with <code className="font-mono">success: true</code>. Your integration must always inspect <code className="font-mono">status</code>, <code className="font-mono">environment</code>, <code className="font-mono">billing_mode</code>, and <code className="font-mono">sandbox_simulated</code> before marking an order fulfilled for an end user.
              </p>
              <CodeBlock
                code={JSON.stringify(
                  {
                    success: true,
                    endpoint_key: 'public.telecom.airtime',
                    status: 'sandbox_simulated',
                    environment: 'sandbox',
                    billing_mode: 'sandbox_dry_run',
                    charged_amount_ngn: 0,
                    wallet_transaction_id: null,
                    execution: { mode: 'sandbox_simulated', reference: 'preq_0123456789abcdef' },
                    fulfillment: {
                      reference: 'SBX-TEL-1A2B3C4D',
                      network: 'MTN',
                      phone_masked: '0801****678',
                      plan_code: null,
                      face_value_ngn: 200,
                      sandbox_simulated: true,
                    },
                    request_id: 'preq_0123456789abcdef',
                    idempotent_replay: false,
                  },
                  null,
                  2
                )}
                language="json"
                caption="Standard fulfillment response envelope"
              />
            </section>

            {/* Section 10 */}
            <section id="sec-10-pending-responses" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                10. JSON Pending Responses
              </h2>
              <p>
                Unlike manual back-office queues that return <code className="font-mono">pending: true</code> immediately and resolve hours later, <strong>all current HAMBAK Public API endpoints execute synchronously</strong> (either via live configured adapters or sandbox simulation). There is no manual ticketed pending flow exposed on <code className="font-mono">/api/v1/public/*</code> right now.
              </p>
              <p>
                If a client HTTP request times out before receiving a response, never assume the transaction failed or issue a brand-new payment immediately. First call <code className="font-mono">GET /api/v1/public/transactions/:reference</code> using your original <code className="font-mono">Idempotency-Key</code>, or safely retry the exact same POST payload with the identical <code className="font-mono">Idempotency-Key</code>.
              </p>
            </section>

            {/* Section 11 */}
            <section id="sec-11-errors" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                11. JSON Failed Responses and Error Codes
              </h2>
              <p>
                Every failed or blocked call returns the same consistent JSON envelope with an explicit machine-readable <code className="font-mono">code</code>, plain-language <code className="font-mono">message</code>, and <code className="font-mono">request_id</code>.
              </p>
              <CodeBlock
                code={JSON.stringify(
                  {
                    success: false,
                    status: 'error',
                    code: 'IDEMPOTENCY_CONFLICT',
                    message: 'Idempotency-Key was already used with a different endpoint or request payload.',
                    request_id: 'preq_err_0123456789',
                    timestamp: '2026-12-27T12:10:00+00:00',
                  },
                  null,
                  2
                )}
                language="json"
                caption="Standard error envelope"
              />
              <div className="border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredErrorCodes.map(err => (
                  <div key={err.code} className="py-3 space-y-0.5 text-sm">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                        {err.httpStatus}
                      </span>
                      <code className="font-mono font-semibold text-red-700 dark:text-red-400">
                        {err.code}
                      </code>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        · {err.category}
                      </span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{err.meaning}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Recommended action: {err.action}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Section 12 */}
            <section id="sec-12-status" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                12. Transaction Status Checking
              </h2>
              <p>
                Two tenant-isolated lookup endpoints let you verify any transaction owned by your API account using either the gateway <code className="font-mono">request_id</code> (<code className="font-mono">preq_*</code>) or your original <code className="font-mono">Idempotency-Key</code>:
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <code className="font-mono text-slate-900 dark:text-white">GET /api/v1/public/transactions/:reference</code> — full transaction snapshot, billing mode, wallet transaction ID, and fulfillment or verification payload.
                </li>
                <li>
                  <code className="font-mono text-slate-900 dark:text-white">GET /api/v1/public/transactions/:reference/receipt</code> — structured JSON receipt carrying a <code className="font-mono">RCPT-*</code> number, issuer name, NGN amount, and clear sandbox disclaimer when simulated.
                </li>
              </ul>
              <CodeBlock
                code={`curl -s "${baseUrl}/api/v1/public/transactions/preq_0123456789abcdef" \\\n  -H "X-Api-Key: ${PLACEHOLDER_SANDBOX_KEY}"\n\ncurl -s "${baseUrl}/api/v1/public/transactions/preq_0123456789abcdef/receipt" \\\n  -H "X-Api-Key: ${PLACEHOLDER_SANDBOX_KEY}"`}
                language="bash"
                caption="Status and receipt lookup"
              />
            </section>

            {/* Section 13 */}
            <section id="sec-13-webhooks" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                13. Webhook Integration
              </h2>
              <p>
                Register an HTTPS endpoint in the <strong>Webhooks</strong> tab to receive signed event notifications. Private, loopback, link-local, and cloud metadata IPs are blocked by SSRF security controls. Your signing secret (<code className="font-mono">whsec_*</code>) is shown once at creation and encrypted at rest with AES-256-GCM.
              </p>

              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Signature &amp; Delivery Headers</h3>
                <ul className="list-disc pl-5 space-y-1 text-sm">
                  <li>
                    <code className="font-mono">X-Hambak-Signature</code>: <code className="font-mono">t=&lt;unix_ts&gt;,v1=&lt;hmac_sha256(secret, ts + "." + raw_body)&gt;</code>
                  </li>
                  <li>
                    <code className="font-mono">X-Hambak-Event</code>: event name (e.g. <code className="font-mono">transaction.completed</code>)
                  </li>
                  <li>
                    <code className="font-mono">X-Hambak-Event-Id</code>: unique delivery ID for deduplicating retries
                  </li>
                  <li>
                    <code className="font-mono">X-Hambak-Idempotency-Key</code>: correlated idempotency key
                  </li>
                </ul>
              </div>

              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Supported Events</h3>
                <dl className="border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                  {WEBHOOK_EVENTS.map(ev => (
                    <div key={ev.name} className="py-2.5 grid grid-cols-1 sm:grid-cols-[200px_minmax(0,1fr)] gap-1 sm:gap-4">
                      <dt>
                        <code className="font-mono font-semibold text-slate-900 dark:text-white">{ev.name}</code>
                      </dt>
                      <dd className="text-slate-600 dark:text-slate-400">{ev.description}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Retry Schedule (Up to 5 Attempts)</h3>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Respond with any HTTP <code className="font-mono">2xx</code> status to acknowledge receipt. Failed deliveries retry automatically with exponential backoff before moving to <code className="font-mono">dead_letter</code>:
                </p>
                <ul className="list-disc pl-5 text-sm space-y-1">
                  {WEBHOOK_RETRY_SCHEDULE.map(item => (
                    <li key={item.attempt}>
                      <strong>{item.attempt}:</strong> {item.delay}
                    </li>
                  ))}
                </ul>
              </div>

              <CodeBlock
                code={JSON.stringify(WEBHOOK_SAMPLE_PAYLOAD, null, 2)}
                language="json"
                caption="Sample webhook event payload"
              />

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Signature Verification Example
                  </h3>
                  <div className="no-print flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setWebhookLang('php')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        webhookLang === 'php'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      PHP
                    </button>
                    <button
                      type="button"
                      onClick={() => setWebhookLang('js')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        webhookLang === 'js'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Node.js
                    </button>
                  </div>
                </div>
                <CodeBlock
                  code={webhookLang === 'php' ? WEBHOOK_PHP_VERIFY : WEBHOOK_JS_VERIFY}
                  language={webhookLang === 'php' ? 'php' : 'javascript'}
                  caption={webhookLang === 'php' ? 'webhook-receiver.php' : 'webhook-receiver.js'}
                />
              </div>
            </section>

            {/* Section 14 */}
            <section id="sec-14-pricing" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                14. Pricing and Available Services
              </h2>
              <p>
                Developer API pricing is maintained strictly separately from HAMBAK retail website pricing and requires explicit CEO approval before going live. Query <code className="font-mono">GET /api/v1/public/pricing</code> (optionally filtered by <code className="font-mono">?domain=</code>) to inspect published NGN rates.
              </p>
              <p>
                The gateway never trusts a caller-supplied unit price on fixed SKUs (mobile data plans, cable bouquets, exam PINs, or identity lookups). Any plan whose calculated total falls below wholesale cost is held automatically with <code className="font-mono">422 PLAN_LOSS_PROTECTED</code>.
              </p>
            </section>

            {/* Section 15 */}
            <section id="sec-15-security" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                15. Rate Limits and Security
              </h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Per-key RPM limits:</strong> Every response returns <code className="font-mono">X-RateLimit-Limit</code>, <code className="font-mono">X-RateLimit-Remaining</code>, and <code className="font-mono">X-RateLimit-Reset</code>. Limits are 120 rpm (health), 60 rpm (read/catalogue/status), 30 rpm (airtime/data), and 20 rpm (cable/electricity/exam PIN/NIN/BVN), capped by your key or account override.
                </li>
                <li>
                  <strong>Quotas &amp; spend caps:</strong> Accounts enforce daily and monthly successful request quotas plus a monthly NGN spend cap checked prior to every live wallet debit.
                </li>
                <li>
                  <strong>Payload size caps:</strong> 8 KB (health, status, receipt), 16 KB (catalogue &amp; account), and 32 KB (POST transactions). Oversized bodies return <code className="font-mono">413 PAYLOAD_TOO_LARGE</code>.
                </li>
                <li>
                  <strong>IP allowlist:</strong> Configure exact IPv4/IPv6 addresses or CIDR blocks per application or key. Unlisted source IPs fail closed with <code className="font-mono">403 IP_NOT_ALLOWLISTED</code>.
                </li>
                <li>
                  <strong>Abuse lockout:</strong> Five invalid API key attempts within 15 minutes trigger a 15-minute temporary lockout (<code className="font-mono">429 API_AUTH_ABUSE_LOCKOUT</code> with <code className="font-mono">Retry-After</code> header).
                </li>
                <li>
                  <strong>Policy blocks:</strong> Standalone resale of restricted media providers (Runware) is permanently blocked (<code className="font-mono">403 RUNWARE_STANDALONE_RESALE_BLOCKED</code>).
                </li>
              </ul>
            </section>

            {/* Section 16 */}
            <section id="sec-16-billing" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                16. Wallet, Billing and Transaction References
              </h2>
              <p>
                Live API charges debit your existing authoritative HAMBAK wallet ledger directly — there is no duplicate shadow wallet. Every live debit uses a unique <code className="font-mono">PUBAPI-*</code> reference linked to your <code className="font-mono">request_id</code> and <code className="font-mono">Idempotency-Key</code>.
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Pre-flight route checks:</strong> Live outbound route availability and approved developer pricing are checked <em>before</em> debiting your wallet to prevent orphaned charges.
                </li>
                <li>
                  <strong>Automatic refunds:</strong> If a live wallet debit succeeds and fulfillment subsequently fails, the gateway automatically credits the full charge back (<code className="font-mono">REFUND_PUBAPI-*</code>), updates billing usage to <code className="font-mono">refunded</code>, sends a <code className="font-mono">transaction.refunded</code> webhook, and returns <code className="font-mono">502 FULFILLMENT_FAILED_REFUNDED</code>.
                </li>
                <li>
                  <strong>Idempotency guarantees:</strong> Sending the same <code className="font-mono">Idempotency-Key</code> with the identical endpoint and payload replays the stored response with <code className="font-mono">idempotent_replay: true</code>. Reusing the key with a different payload returns <code className="font-mono">409 IDEMPOTENCY_CONFLICT</code>.
                </li>
              </ul>
            </section>

            {/* Section 17 */}
            <section id="sec-17-code-samples" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                  17. PHP, JavaScript and cURL Examples
                </h2>
                <div className="no-print flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
                  {[
                    { id: 'curl', label: 'cURL' },
                    { id: 'php', label: 'PHP' },
                    { id: 'js', label: 'JavaScript' },
                  ].map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCodeTab(tab.id as 'curl' | 'php' | 'js')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        codeTab === tab.id
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <FileCode2 className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  ))}
                </div>
              </div>
              <p>
                End-to-end example showing how to initiate a sandbox airtime request with an <code className="font-mono">Idempotency-Key</code> and retrieve its structured JSON receipt.
              </p>
              {codeTab === 'curl' && (
                <CodeBlock code={buildCurlQuickstart(baseUrl)} language="bash" caption="airtime-quickstart.sh" />
              )}
              {codeTab === 'php' && (
                <CodeBlock code={buildPhpFullExample(baseUrl)} language="php" caption="airtime-and-receipt.php" />
              )}
              {codeTab === 'js' && (
                <CodeBlock code={buildJsFullExample(baseUrl)} language="javascript" caption="airtime-and-receipt.mjs" />
              )}
            </section>

            {/* Section 18 */}
            <section id="sec-18-faq" className="scroll-mt-6 pt-8 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                18. Frequently Asked Questions
              </h2>
              <div className="border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
                {FAQ_ITEMS.map(item => (
                  <div key={item.q} className="py-4 space-y-1.5">
                    <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white">
                      {item.q}
                    </h3>
                    <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                      {item.a}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
