/**
 * @file src/pages/admin/PrivateAiStudioPage.tsx
 * HAMBAK Private AI & LLM Development Studio — strictly superadmin-only dark workspace.
 * Matches the clean Google AI Studio / ChatGPT mobile & desktop layout (#131314 / #1E1F20).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Code2,
  HardDrive,
  Loader2,
  Menu,
  MessageSquare,
  Settings,
  Smartphone,
  SquarePen,
} from 'lucide-react';
import { privateAiStudioApi } from '../../lib/privateAiStudioApi';
import { StudioSidebar } from '../../components/private-ai/StudioSidebar';
import { StudioChatView } from '../../components/private-ai/StudioChatView';
import { StudioModelsView } from '../../components/private-ai/StudioModelsView';
import { StudioDevicesView } from '../../components/private-ai/StudioDevicesView';
import { StudioDevWorkspaceView } from '../../components/private-ai/StudioDevWorkspaceView';
import { StudioManageViews } from '../../components/private-ai/StudioManageViews';
import { StudioEnvDeployView } from '../../components/private-ai/StudioEnvDeployView';
import { StudioHacosBridgeView } from '../../components/private-ai/StudioHacosBridgeView';
import { browserLlmEngine, type BrowserEngineSnapshot } from '../../lib/webllm/browserLlmEngine';
import type {
  StudioConversationSummary,
  StudioHostingInfo,
  StudioMessage,
  StudioModel,
  StudioNode,
  StudioSettings,
  StudioViewSection,
} from '../../components/private-ai/types';

export function PrivateAiStudioPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<StudioViewSection>('chat');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [hosting, setHosting] = useState<StudioHostingInfo | null>(null);
  const [settings, setSettings] = useState<StudioSettings | null>(null);
  const [models, setModels] = useState<StudioModel[]>([]);
  const [nodes, setNodes] = useState<StudioNode[]>([]);
  const [onlineNodes, setOnlineNodes] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState(0);

  const [conversations, setConversations] = useState<StudioConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StudioMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [routingNotice, setRoutingNotice] = useState<string | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [useLocalBrowser, setUseLocalBrowser] = useState(false);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [streamingTps, setStreamingTps] = useState<number | null>(null);
  const [engineSnap, setEngineSnap] = useState<BrowserEngineSnapshot>(() => browserLlmEngine.getSnapshot());
  const stoppedRef = useRef(false);
  const activeJobIdRef = useRef<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const sendingRef = useRef(false);

  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const unsub = browserLlmEngine.subscribe(setEngineSnap);
    return () => unsub();
  }, []);

  const refreshOverview = useCallback(async () => {
    const [ov, convRes] = await Promise.all([
      privateAiStudioApi.getOverview(),
      privateAiStudioApi.listConversations(),
    ]);
    setHosting(ov.hosting);
    setSettings(ov.settings);
    setModels(ov.models);
    setNodes(ov.nodes);
    setOnlineNodes(ov.online_nodes);
    setPendingApprovals(ov.pending_tool_approvals);
    setConversations(convRes.conversations);
    setSelectedNodeId((prev) => {
      if (prev && ov.nodes.some((n) => n.id === prev && n.status !== 'revoked')) return prev;
      // Default to Auto (null) when an always-on server or multiple runtimes exist so intelligent routing handles failover
      return null;
    });
  }, []);

  useEffect(() => {
    let active = true;
    refreshOverview()
      .catch((err: any) => {
        if (active) setLoadError(err?.message || 'Unable to load Private AI Studio.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const tick = () => {
      if (!active || document.hidden || sendingRef.current) return;
      void refreshOverview().catch(() => {
        // Keep last good overview state during transient mobile/network hiccups
      });
    };
    const timer = window.setInterval(tick, 20000);
    const onVisibility = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refreshOverview]);

  const handleNewConversation = () => {
    setActiveConversationId(null);
    setMessages([]);
    setChatError(null);
    setRoutingNotice(null);
    setActiveSection('chat');
  };

  const handleSelectConversation = async (id: string) => {
    setChatError(null);
    setActiveSection('chat');
    try {
      const res = await privateAiStudioApi.getConversation(id);
      setActiveConversationId(res.conversation.id);
      setMessages(res.messages);
      if (res.conversation.model_id) setSelectedModelId(res.conversation.model_id);
    } catch (err: any) {
      setChatError(err?.message || 'Unable to load conversation.');
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await privateAiStudioApi.deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMessages([]);
      }
    } catch (err: any) {
      setChatError(err?.message || 'Unable to delete conversation.');
    }
  };

  const handleSend = async (text: string) => {
    setSending(true);
    setChatError(null);
    setRoutingNotice(null);
    stoppedRef.current = false;

    if (useLocalBrowser) {
      if (!engineSnap.loadedModelId) {
        setChatError('No local browser model is loaded yet. Open Model management → Browser Runtime (WebLLM) and click "Load on This Device".');
        setSending(false);
        return;
      }
      setStreamingText('');
      try {
        const prior = messages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .slice(-12)
          .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
        const systemPrompt =
          activeSection === 'coding'
            ? 'You are HAMBAK Coding Assistant running locally inside the administrator browser via WebLLM WebGPU. Be accurate and concise. You never have access to raw .env secrets or production credentials.'
            : 'You are a private assistant running locally inside the administrator browser via WebLLM WebGPU with zero cloud compute.';
        const result = await browserLlmEngine.generateStream(
          [{ role: 'system', content: systemPrompt }, ...prior, { role: 'user', content: text }],
          (partial) => {
            if (!stoppedRef.current) setStreamingText(partial);
          },
          { temperature: activeSection === 'coding' ? 0.2 : 0.5, maxTokens: 512 }
        );

        const saved = await privateAiStudioApi.persistBrowserChatTurn({
          conversation_id: activeConversationId,
          mode: activeSection === 'coding' ? 'coding' : 'chat',
          user_message: text,
          assistant_message: result.content || '(Generation stopped before tokens were emitted.)',
          model_id: result.modelId,
          device_label: engineSnap.deviceLabel,
          token_count: result.tokenCount,
          latency_ms: result.latencyMs,
          tokens_per_sec: result.tokensPerSec,
          ttft_ms: result.ttftMs,
          stopped: result.stopped,
        });
        setActiveConversationId(saved.conversation_id);
        setMessages((prev) => [...prev, saved.user_message, saved.assistant_message]);
        await refreshOverview();
      } catch (err: any) {
        setChatError(err?.message || 'Local WebLLM chat failed.');
      } finally {
        setStreamingText(null);
        setSending(false);
      }
      return;
    }

    try {
      const res = await privateAiStudioApi.sendChat({
        conversation_id: activeConversationId,
        message: text,
        mode: activeSection === 'coding' ? 'coding' : 'chat',
        model_id: selectedModelId,
        node_id: selectedNodeId,
      });
      if (stoppedRef.current) return;
      setActiveConversationId(res.conversation_id);
      setMessages((prev) => [...prev, res.user_message, res.assistant_message]);

      if (res.routing?.fallback_used && res.routing.fallback_reason) {
        setRoutingNotice(res.routing.fallback_reason);
      } else if (res.routing?.explanation && res.queued) {
        setRoutingNotice(res.routing.explanation);
      }

      if (res.queued && res.job_id) {
        const jobId = res.job_id;
        activeJobIdRef.current = jobId;
        setStreamingText(`Waiting for ${res.node_name || 'HAMBAK Private AI Runtime'}...`);
        await new Promise<void>((resolve) => {
          const timer = window.setInterval(async () => {
            if (stoppedRef.current) {
              window.clearInterval(timer);
              pollTimerRef.current = null;
              resolve();
              return;
            }
            try {
              const jRes = await privateAiStudioApi.getInferenceJob(jobId);
              const job = jRes.job;
              const liveText = job.streamed_content || job.result_content || '';
              if (job.tokens_per_sec && Number(job.tokens_per_sec) > 0) {
                setStreamingTps(Number(job.tokens_per_sec));
              }
              if (liveText) {
                setStreamingText(liveText);
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === res.assistant_message.id
                      ? { ...m, content: liveText, token_count: job.total_tokens || job.completion_tokens || m.token_count }
                      : m
                  )
                );
              }
              if (['completed', 'failed', 'cancelled', 'expired'].includes(job.status)) {
                window.clearInterval(timer);
                pollTimerRef.current = null;
                activeJobIdRef.current = null;
                setStreamingTps(null);
                const finalText =
                  job.status === 'failed'
                    ? `Local runtime error: ${job.error_message || 'Unknown error'}`
                    : job.status === 'expired'
                    ? 'Local runtime node went offline before finishing this request.'
                    : job.result_content || job.streamed_content || '(Stopped.)';
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === res.assistant_message.id
                      ? {
                          ...m,
                          content: finalText,
                          model_name: job.model_name || m.model_name,
                          token_count: job.total_tokens || job.completion_tokens || 0,
                          latency_ms: job.latency_ms || 0,
                          status:
                            job.status === 'completed'
                              ? 'completed'
                              : job.status === 'cancelled'
                              ? 'stopped'
                              : 'error',
                        }
                      : m
                  )
                );
                resolve();
              }
            } catch {
              // Keep polling on brief mobile hiccups
            }
          }, 700);
          pollTimerRef.current = timer;
        });
      }
      await refreshOverview();
    } catch (err: any) {
      setChatError(err?.message || 'Chat request failed.');
    } finally {
      activeJobIdRef.current = null;
      setStreamingText(null);
      setStreamingTps(null);
      setSending(false);
    }
  };

  const handleStop = () => {
    stoppedRef.current = true;
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (activeJobIdRef.current) {
      void privateAiStudioApi.cancelInferenceJob(activeJobIdRef.current).catch(() => {});
      activeJobIdRef.current = null;
    }
    if (useLocalBrowser) {
      browserLlmEngine.stopGeneration();
    }
    setStreamingText(null);
    setStreamingTps(null);
    setSending(false);
  };

  const activeNode = nodes.find((n) => n.id === selectedNodeId && n.status !== 'revoked');
  const alwaysOnOnline = nodes.find((n) => n.device_class === 'always_on_server' && n.status === 'online');
  const firstOnlineReal = alwaysOnOnline || nodes.find((n) => n.status === 'online' && n.runtime_type !== 'mock_test');
  const runtimeLabel = useLocalBrowser && engineSnap.loadedModelId
    ? `Local WebLLM · ${engineSnap.deviceLabel}`
    : activeNode
    ? activeNode.runtime_type === 'mock_test'
      ? 'Mock Test Adapter (UI test)'
      : activeNode.runtime_type === 'browser_webllm'
      ? 'Browser WebLLM (This Device)'
      : `${activeNode.device_label || activeNode.name} · ${activeNode.status === 'online' ? 'Online' : 'Offline'}`
    : firstOnlineReal
    ? `Auto · ${firstOnlineReal.device_label || firstOnlineReal.name} Online`
    : typeof navigator !== 'undefined' && !('gpu' in navigator)
    ? 'Offline — connect Always-On Server or laptop'
    : 'Shared Hosting Control Plane (0 runtimes online)';

  const headerTitle: Record<StudioViewSection, string> = {
    chat: 'Private AI Studio',
    coding: 'Coding assistant',
    explorer: 'Project explorer',
    editor: 'Code editor',
    file_analysis: 'File analysis',
    database: 'Database assistant',
    api_dev: 'API development',
    debugging: 'Debugging centre',
    terminal: 'Terminal & testing',
    models: 'Model management',
    devices: 'Devices & runtimes',
    knowledge: 'Knowledge base',
    logs: 'AI usage & logs',
    settings: 'System settings',
    env_deploy: 'Deploy & .env Locator',
    hacos_bridge: 'HACOS Private Runtime Bridge',
  };

  if (loading) {
    return (
      <div className="min-h-[calc(100vh-64px)] bg-[#131314] text-[#C4C7C5] flex items-center justify-center gap-2.5">
        <Loader2 className="w-5 h-5 animate-spin text-[#E3E3E3]" />
        <span className="text-[13.5px]">Loading Private AI Studio...</span>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-[calc(100vh-64px)] bg-[#131314] text-[#E3E3E3] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-[#1E1F20] border border-red-400/25 p-6 space-y-3 text-center">
          <h2 className="text-[16px] font-semibold text-white">Access unavailable</h2>
          <p className="text-[13px] text-red-200">{loadError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-64px)] min-h-[600px] w-full bg-[#131314] text-[#E3E3E3] overflow-hidden">
      <StudioSidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        conversations={conversations}
        activeConversationId={activeConversationId}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
        onDeleteConversation={handleDeleteConversation}
        runtimeLabel={runtimeLabel}
        onlineNodes={onlineNodes}
        pendingApprovals={pendingApprovals}
      />

      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Clean minimal studio top bar matching mobile & desktop screenshots */}
        <header className="h-14 px-3 sm:px-5 border-b border-white/[0.08] bg-[#131314] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="md:hidden w-10 h-10 rounded-full bg-[#1E1F20] hover:bg-[#2A2B2E] flex items-center justify-center text-[#E3E3E3] shrink-0"
              aria-label="Open studio navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-[14.5px] font-semibold text-[#E3E3E3] truncate">
                {headerTitle[activeSection]}
              </h1>
              <p className="text-[11px] text-[#8E918F] truncate hidden sm:block">
                {runtimeLabel}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveSection('models')}
              className={`h-9 px-3 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 transition ${
                activeSection === 'models'
                  ? 'bg-[#2F6FED] text-white'
                  : 'bg-[#1E1F20] hover:bg-[#2A2B2E] text-[#E3E3E3] border border-white/[0.08]'
              }`}
              title="Model Library / My Downloaded Models"
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Model Library</span>
              <span className="sm:hidden">Models</span>
            </button>
            <button
              type="button"
              onClick={handleNewConversation}
              className="w-9 h-9 rounded-full bg-[#1E1F20] hover:bg-[#2A2B2E] flex items-center justify-center text-[#C4C7C5] hover:text-white transition"
              aria-label="New conversation"
              title="New conversation"
            >
              <SquarePen className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('settings')}
              className="w-9 h-9 rounded-full bg-[#1E1F20] hover:bg-[#2A2B2E] flex items-center justify-center text-[#C4C7C5] hover:text-white transition"
              aria-label="System settings"
              title="System settings"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Active workspace panel */}
        {(activeSection === 'chat' || activeSection === 'coding') && (
          <StudioChatView
            mode={activeSection}
            messages={messages}
            sending={sending}
            models={models}
            nodes={nodes}
            selectedModelId={selectedModelId}
            selectedNodeId={selectedNodeId}
            privateLocalOnly={settings?.private_local_models_only ?? true}
            useLocalBrowser={useLocalBrowser}
            localModelId={engineSnap.loadedModelId}
            localDeviceLabel={engineSnap.deviceLabel}
            streamingText={streamingText}
            streamingTps={streamingTps}
            routingNotice={routingNotice}
            onToggleLocalBrowser={setUseLocalBrowser}
            onSelectModel={setSelectedModelId}
            onSelectNode={setSelectedNodeId}
            onSend={handleSend}
            onStop={handleStop}
            onNavigateSection={setActiveSection}
            error={chatError}
          />
        )}

        {activeSection === 'models' && (
          <StudioModelsView
            hosting={hosting}
            settings={settings}
            models={models}
            nodes={nodes}
            onRefresh={refreshOverview}
            onJumpToChat={() => {
              setUseLocalBrowser(true);
              setActiveSection('chat');
            }}
          />
        )}

        {activeSection === 'devices' && (
          <StudioDevicesView
            models={models}
            onRefreshStudio={refreshOverview}
            onJumpToModels={() => setActiveSection('models')}
          />
        )}

        {(activeSection === 'explorer' ||
          activeSection === 'editor' ||
          activeSection === 'file_analysis' ||
          activeSection === 'database' ||
          activeSection === 'api_dev' ||
          activeSection === 'debugging' ||
          activeSection === 'terminal') && (
          <StudioDevWorkspaceView
            section={activeSection}
            onRefreshCounts={refreshOverview}
          />
        )}

        {(activeSection === 'knowledge' ||
          activeSection === 'logs' ||
          activeSection === 'settings') && (
          <StudioManageViews
            section={activeSection}
            settings={settings}
            onSettingsUpdated={(next) => setSettings(next)}
          />
        )}

        {activeSection === 'env_deploy' && (
          <StudioEnvDeployView onRefreshCounts={refreshOverview} />
        )}

        {activeSection === 'hacos_bridge' && (
          <StudioHacosBridgeView
            settings={settings}
            onSettingsUpdated={(next) => setSettings(next)}
          />
        )}

        {/* Mobile / Android bottom navigation bar */}
        <nav
          aria-label="Mobile AI Studio navigation"
          className="md:hidden h-14 border-t border-white/[0.08] bg-[#161719] px-1 grid grid-cols-5 items-center shrink-0"
        >
          {(
            [
              { id: 'chat', label: 'Chat', icon: MessageSquare },
              { id: 'coding', label: 'Tools', icon: Code2 },
              { id: 'models', label: 'Models', icon: HardDrive },
              { id: 'devices', label: 'Devices', icon: Smartphone },
              { id: 'logs', label: 'History', icon: Activity },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active =
              activeSection === item.id ||
              (item.id === 'coding' &&
                ['explorer', 'editor', 'file_analysis', 'database', 'api_dev', 'debugging', 'terminal'].includes(activeSection));
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveSection(item.id)}
                className={`h-full flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium transition ${
                  active ? 'text-[#5C9DFF]' : 'text-[#8E918F] hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

export default PrivateAiStudioPage;
