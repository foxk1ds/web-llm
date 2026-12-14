'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Sidebar from '@/components/Sidebar';
import ChatWindow from '@/components/ChatWindow';
import SettingsSheet from '@/components/SettingsSheet';
import { PERMISSION_LABELS } from '@/components/ChatInput';
import type { SlashCommand } from '@/lib/commands';
import { OllamaError, fetchModels, isAbortError, streamChat } from '@/lib/ollama';
import { AgentError, respondToApproval, runAgent } from '@/lib/agentClient';
import { hasAttachments, titleFromAttachments, toWireMessage } from '@/lib/attachments';
import {
  DEFAULT_SETTINGS,
  clearAllData,
  createId,
  fetchServerSessions,
  loadActiveId,
  loadSessions,
  loadSettings,
  PERMISSION_MODES,
  mergeSessions,
  pushServerSessions,
  saveActiveId,
  saveSessions,
  saveSettings,
} from '@/lib/storage';
import type {
  AgentDoneReason,
  AgentMode,
  Attachment,
  ChatSession,
  ConnectionState,
  Message,
  MessageStats,
  OllamaModel,
  PermissionMode,
  Settings,
  ToolCall,
  WireMessage,
} from '@/types';

const PERSIST_INTERVAL_MS = 1000;

const MAX_TITLE_LENGTH = 60;

/** Generation settings that the user controls, in Ollama's option names. */
function samplingOptions(prefs: Settings): { temperature: number; num_predict: number } {
  return { temperature: prefs.temperature, num_predict: prefs.maxTokens };
}

const FONT_SIZE_PX: Record<Settings['fontSize'], string> = {
  sm: '15px',
  default: '16px',
  lg: '17px',
  xl: '19px',
};

function usableForWire(message: Message): boolean {
  if (message.status === 'error') return false;
  return hasAttachments(message) || message.content.trim().length > 0;
}

function buildHistory(messages: Message[]): WireMessage[] {
  return messages
    .filter(usableForWire)
    .map(toWireMessage)
    .filter((message): message is WireMessage => message !== null);
}

export default function Page() {
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [connection, setConnection] = useState<ConnectionState>('checking');
  const [connectionMessage, setConnectionMessage] = useState('');

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const [prefs, setPrefs] = useState<Settings>(DEFAULT_SETTINGS);
  const {
    selectedModel,
    systemPrompt,
    theme,
    workspace: workspacePref,
    showJson: showJsonPref,
    enterToSend: enterToSendPref,
    showTimestamps: showTimestampsPref,
  } = prefs;
  // `Settings` keeps these optional for older saved payloads; normalise once.
  const showJson = showJsonPref === true;
  const enterToSend = enterToSendPref !== false;
  const showTimestamps = showTimestampsPref !== false;
  const streamEnabled = prefs.streaming !== false;
  const selectedModelRef = useRef(selectedModel);
  selectedModelRef.current = selectedModel;

  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Conversation id whose "clear" confirmation is open. */
  const [clearRequest, setClearRequest] = useState<string | null>(null);
  const [newChatShortcut, setNewChatShortcut] = useState('Ctrl+N');

  const abortRef = useRef<AbortController | null>(null);

  const activeRunRef = useRef<{
    runId: string | null;
    sessionId: string;
    messageId: string;
  } | null>(null);

  const patchPrefs = useCallback((patch: Partial<Settings>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
    // The system prompt belongs to the conversation as well as to defaults.
    if ('systemPrompt' in patch) {
      setSessions((prev) =>
        prev.map((s) => (s.id === activeIdRef.current ? { ...s, systemPrompt: patch.systemPrompt ?? '' } : s)),
      );
    }
  }, []);

  // `mode` and `workspace` are optional in Settings only for legacy payloads.
  const mode: AgentMode = prefs.mode === 'chat' ? 'chat' : 'agent';
  const workspace = workspacePref ?? null;

  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  /** What the connection state will be once the in-flight refresh settles. */
  const connectionAfterRef = useRef<ConnectionState>('checking');

  const refreshModels = useCallback(async () => {
    setModelsLoading(true);
    try {
      const list = await fetchModels();
      setModels(list);
      connectionAfterRef.current = 'online';
      setConnection('online');
      setConnectionMessage('');
      patchPrefs({
        selectedModel:
          selectedModelRef.current && list.some((m) => m.name === selectedModelRef.current)
            ? selectedModelRef.current
            : (list[0]?.name ?? null),
      });
    } catch (err) {
      const unreachable = err instanceof OllamaError && err.code === 'OLLAMA_UNREACHABLE';
      connectionAfterRef.current = unreachable ? 'offline' : 'online';
      setConnection(unreachable ? 'offline' : 'online');
      setConnectionMessage(err instanceof Error ? err.message : 'Could not load models.');
      if (unreachable) setModels([]);
    } finally {
      setModelsLoading(false);
    }
  }, [patchPrefs]);

  useEffect(() => {
    void refreshModels();
  }, [refreshModels]);

  /** False until the on-disk copy was read; until then a write could overwrite chats we have not seen. */
  const serverSyncRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setPrefs(loadSettings());

    void fetchServerSessions().then((remote) => {
      if (cancelled) return;
      const local = loadSessions();
      const storedSessions = remote ? mergeSessions(local, remote) : local;
      serverSyncRef.current = remote !== null;

      setSessions(storedSessions);
      const storedActive = loadActiveId();
      setActiveId(
        storedActive && storedSessions.some((s) => s.id === storedActive) ? storedActive : null,
      );
      setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Every appearance preference is reflected on <html> so the whole tree,
  // including portals, follows it.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', prefs.theme === 'dark');
    root.style.setProperty('--chat-font-size', FONT_SIZE_PX[prefs.fontSize]);
    root.dataset.density = prefs.density;
  }, [prefs.theme, prefs.fontSize, prefs.density]);


  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  const lastPersistRef = useRef(0);
  useEffect(() => {
    if (!hydrated) return;

    const persist = () => {
      lastPersistRef.current = Date.now();
      saveSessions(sessions);
      if (serverSyncRef.current) pushServerSessions(sessions);
    };

    const elapsed = Date.now() - lastPersistRef.current;
    if (elapsed >= PERSIST_INTERVAL_MS) {
      persist();
      return;
    }

    const timer = setTimeout(persist, PERSIST_INTERVAL_MS - elapsed);
    return () => clearTimeout(timer);
  }, [sessions, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    const flush = () => saveSessions(sessionsRef.current);
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, [hydrated]);

  useEffect(() => {
    if (hydrated) saveSettings(prefs);
  }, [prefs, hydrated]);

  useEffect(() => {
    if (hydrated) saveActiveId(activeId);
  }, [activeId, hydrated]);

  const patchMessage = useCallback(
    (sessionId: string, messageId: string, patch: (message: Message) => Message) => {
      setSessions((prev) =>
        prev.map((session) =>
          session.id !== sessionId
            ? session
            : {
                ...session,
                updatedAt: Date.now(),
                messages: session.messages.map((m) => (m.id === messageId ? patch(m) : m)),
              },
        ),
      );
    },
    [],
  );

  const runCompletion = useCallback(
    async (
      sessionId: string,
      assistantId: string,
      history: WireMessage[],
      model: string,
      prompt: string,
      options: { temperature?: number; num_predict?: number },
    ) => {
      const controller = new AbortController();
      abortRef.current = controller;
      setStreaming(true);
      setError(null);

      let pendingContent = '';
      let pendingThinking = '';
      let frameHandle = 0;
      let dirty = false;
      let stats: MessageStats | undefined;

      const flush = () => {
        frameHandle = 0;
        if (!dirty) return;
        dirty = false;

        const contentChunk = pendingContent;
        const thinkingChunk = pendingThinking;
        pendingContent = '';
        pendingThinking = '';

        patchMessage(sessionId, assistantId, (m) => ({
          ...m,
          content: m.content + contentChunk,
          thinking: thinkingChunk ? (m.thinking ?? '') + thinkingChunk : m.thinking,
        }));
      };

      const schedule = () => {
        if (dirty) return;
        dirty = true;
        frameHandle = requestAnimationFrame(flush);
      };

      const flushNow = () => {
        if (frameHandle) {
          cancelAnimationFrame(frameHandle);
          frameHandle = 0;
        }
        flush();
      };

      try {
        await streamChat({
          model,
          messages: history,
          system: prompt,
          options,
          signal: controller.signal,
          onToken: (token) => {
            pendingContent += token;
            schedule();
          },
          onThinking: (token) => {
            pendingThinking += token;
            schedule();
          },
          onDone: (received) => {
            stats = received;
          },
        });

        flushNow();
        patchMessage(sessionId, assistantId, (m) =>
          m.content.trim().length === 0
            ? {
                ...m,
                status: 'error',
                content:
                  'The model returned an empty response. Try sending the message again, or switch to a different model.',
              }
            : { ...m, status: 'complete', stats },
        );
      } catch (err) {
        flushNow();

        if (isAbortError(err)) {
          patchMessage(sessionId, assistantId, (m) => ({ ...m, status: 'stopped' }));
        } else {
          const message = err instanceof Error ? err.message : 'Generation failed.';
          patchMessage(sessionId, assistantId, (m) => ({
            ...m,
            status: 'error',
            content: m.content.trim().length > 0 ? m.content : '',
            error: message,
          }));
          if (err instanceof OllamaError && err.code === 'OLLAMA_UNREACHABLE') {
            setConnection('offline');
            setConnectionMessage(message);
          }
        }
      } finally {
        if (frameHandle) cancelAnimationFrame(frameHandle);
        abortRef.current = null;
        setStreaming(false);
      }
    },
    [patchMessage],
  );

  const runAgentTurn = useCallback(
    async (
      sessionId: string,
      assistantId: string,
      history: WireMessage[],
      model: string,
      prompt: string,
      workspacePath: string | null,
      options: { temperature?: number; num_predict?: number },
    ) => {
      const controller = new AbortController();
      abortRef.current = controller;
      setStreaming(true);
      setError(null);

      activeRunRef.current = { runId: null, sessionId, messageId: assistantId };

      let pendingContent = '';
      let pendingThinking = '';
      let frameHandle = 0;
      let dirty = false;

      const outcome: {
        reason: AgentDoneReason;
        stats?: MessageStats;
        error: string | null;
      } = { reason: 'complete', error: null };

      let calls: ToolCall[] = [];

      const flush = () => {
        frameHandle = 0;
        if (!dirty) return;
        dirty = false;

        const contentChunk = pendingContent;
        const thinkingChunk = pendingThinking;
        pendingContent = '';
        pendingThinking = '';

        patchMessage(sessionId, assistantId, (m) => ({
          ...m,
          content: m.content + contentChunk,
          thinking: thinkingChunk ? (m.thinking ?? '') + thinkingChunk : m.thinking,
        }));
      };

      const schedule = () => {
        if (dirty) return;
        dirty = true;
        frameHandle = requestAnimationFrame(flush);
      };

      const flushNow = () => {
        if (frameHandle) {
          cancelAnimationFrame(frameHandle);
          frameHandle = 0;
        }
        flush();
      };

      try {
        await runAgent({
          model,
          messages: history,
          system: prompt,
          workspace: workspacePath ?? undefined,
          permission: prefsRef.current.permission ?? 'manual',
          options,
          signal: controller.signal,
          onEvent: (event) => {
            switch (event.type) {
              case 'run':
                if (activeRunRef.current) activeRunRef.current.runId = event.runId;
                break;
              case 'token':
                pendingContent += event.value;
                schedule();
                break;
              case 'thinking':
                pendingThinking += event.value;
                schedule();
                break;
              case 'tool_call': {
                flushNow();
                const existingIndex = calls.findIndex((c) => c.id === event.call.id);
                calls =
                  existingIndex >= 0
                    ? calls.map((c, i) => (i === existingIndex ? event.call : c))
                    : [...calls, event.call];
                patchMessage(sessionId, assistantId, (m) => ({ ...m, toolCalls: calls }));
                break;
              }
              case 'retract':
                flushNow();
                patchMessage(sessionId, assistantId, (m) => ({
                  ...m,
                  content: m.content.split(event.text).join('').trim(),
                }));
                break;
              case 'tool_result':
                calls = calls.map((call) =>
                  call.id === event.id
                    ? {
                        ...call,
                        // A result arriving while still awaiting approval means the user denied it.
                        status: event.ok
                          ? 'ok'
                          : call.status === 'awaiting_approval' || call.status === 'denied'
                            ? 'denied'
                            : 'error',
                        result: event.result,
                        durationMs: event.durationMs,
                      }
                    : call,
                );
                patchMessage(sessionId, assistantId, (m) => ({ ...m, toolCalls: calls }));
                break;
              case 'done':
                outcome.stats = event.stats;
                outcome.reason = event.reason;
                break;
              case 'error':
                outcome.error = event.message;
                break;
              case 'step':
                // Keep each step's prose in its own paragraph instead of gluing it to the last one.
                if (event.index > 0) {
                  flushNow();
                  patchMessage(sessionId, assistantId, (m) =>
                    m.content.trim() && !m.content.endsWith('\n\n') ? { ...m, content: `${m.content}\n\n` } : m,
                  );
                }
                break;
            }
          },
        });

        flushNow();

        if (outcome.error) {
          patchMessage(sessionId, assistantId, (m) => ({
            ...m,
            status: 'error',
            error: outcome.error ?? 'The agent run failed.',
          }));
        } else if (outcome.reason === 'stopped') {
          patchMessage(sessionId, assistantId, (m) => ({ ...m, status: 'stopped' }));
        } else if (outcome.reason === 'max_steps') {
          patchMessage(sessionId, assistantId, (m) => ({
            ...m,
            status: 'complete',
            stats: outcome.stats,
            error: `Stopped after the step limit. The model kept requesting tools without answering — try narrowing the request.`,
          }));
        } else {
          patchMessage(sessionId, assistantId, (m) =>
            m.content.trim().length === 0 && !m.toolCalls?.length
              ? {
                  ...m,
                  status: 'error',
                  error:
                    'The model returned nothing. In agent mode the model must be able to follow the tool protocol — try a larger model.',
                }
              : { ...m, status: 'complete', stats: outcome.stats },
          );
        }
      } catch (err) {
        flushNow();
        if (isAbortError(err)) {
          patchMessage(sessionId, assistantId, (m) => ({ ...m, status: 'stopped' }));
        } else {
          const message = err instanceof Error ? err.message : 'The agent run failed.';
          patchMessage(sessionId, assistantId, (m) => ({
            ...m,
            status: 'error',
            error: message,
          }));
          if (err instanceof AgentError && err.code === 'OLLAMA_UNREACHABLE') {
            setConnection('offline');
            setConnectionMessage(message);
          }
        }
      } finally {
        if (frameHandle) cancelAnimationFrame(frameHandle);
        abortRef.current = null;
        setStreaming(false);
      }
    },
    [patchMessage],
  );

  const handleSend = useCallback(
    (text: string, attachments: Attachment[] = []) => {
      const trimmed = text.trim();
      if ((!trimmed && attachments.length === 0) || streaming || !selectedModel) return;

      const existing = activeId ? (sessions.find((s) => s.id === activeId) ?? null) : null;
      const sessionId = existing?.id ?? createId();

      const userMessage: Message = {
        id: createId(),
        role: 'user',
        content: trimmed,
        createdAt: Date.now(),
        status: 'complete',
        ...(attachments.length > 0 ? { attachments } : {}),
      };
      const assistantMessage: Message = {
        id: createId(),
        role: 'assistant',
        content: '',
        createdAt: Date.now(),
        model: selectedModel,
        status: 'streaming',
      };

      const history = buildHistory([...(existing?.messages ?? []), userMessage]);

      if (existing) {
        setSessions((prev) =>
          prev.map((s) =>
            s.id !== sessionId
              ? s
              : {
                  ...s,
                  model: selectedModel,
                  systemPrompt,
                  updatedAt: Date.now(),
                  messages: [...s.messages, userMessage, assistantMessage],
                },
          ),
        );
      } else {
        const session: ChatSession = {
          id: sessionId,
          title: buildTitle(trimmed, attachments),
          model: selectedModel,
          systemPrompt,
          messages: [userMessage, assistantMessage],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        setSessions((prev) => [session, ...prev]);
        setActiveId(sessionId);
      }

      const options = samplingOptions(prefsRef.current);

      if (mode === 'agent') {
        void runAgentTurn(
          sessionId,
          assistantMessage.id,
          history,
          selectedModel,
          systemPrompt,
          workspace,
          options,
        );
      } else {
        void runCompletion(
          sessionId,
          assistantMessage.id,
          history,
          selectedModel,
          systemPrompt,
          options,
        );
      }
    },
    [activeId, sessions, streaming, selectedModel, systemPrompt, mode, workspace, runCompletion, runAgentTurn],
  );
  const handleRegenerate = useCallback(() => {
    if (!activeId || streaming || !selectedModel) return;

    const session = sessions.find((s) => s.id === activeId);
    if (!session) return;

    const kept = [...session.messages];
    while (kept.length > 0 && kept[kept.length - 1].role === 'assistant') kept.pop();
    if (kept.length === 0) return;

    const assistantMessage: Message = {
      id: createId(),
      role: 'assistant',
      content: '',
      createdAt: Date.now(),
      model: selectedModel,
      status: 'streaming',
    };

    const history = kept
      .filter((m) => m.content.trim().length > 0 || hasAttachments(m))
      .map(toWireMessage)
      .filter((message): message is WireMessage => message !== null);

    setSessions((prev) =>
      prev.map((s) =>
        s.id !== activeId
          ? s
          : {
              ...s,
              model: selectedModel,
              updatedAt: Date.now(),
              messages: [...kept, assistantMessage],
            },
      ),
    );

    const options = samplingOptions(prefsRef.current);
    if (mode === 'agent') {
      void runAgentTurn(
        activeId,
        assistantMessage.id,
        history,
        selectedModel,
        systemPrompt,
        workspace,
        options,
      );
    } else {
      void runCompletion(activeId, assistantMessage.id, history, selectedModel, systemPrompt, options);
    }
  }, [activeId, sessions, streaming, selectedModel, systemPrompt, mode, workspace, runCompletion, runAgentTurn]);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleDecideTool = useCallback(
    async (callId: string, approved: boolean) => {
      const active = activeRunRef.current;
      if (!active?.runId) return;

      const resolved = await respondToApproval(active.runId, callId, approved);
      if (resolved) return;

      patchMessage(active.sessionId, active.messageId, (m) => ({
        ...m,
        toolCalls: (m.toolCalls ?? []).map((call) =>
          call.id === callId
            ? {
                ...call,
                status: 'denied',
                error:
                  'This approval prompt is no longer active — the run was stopped, timed out, or the server restarted. Send the message again to retry.',
              }
            : call,
        ),
      }));
    },
    [patchMessage],
  );

  const handleNewChat = useCallback(() => {
    abortRef.current?.abort();
    setActiveId(null);
    setError(null);
    setSidebarOpen(false);
  }, []);

  useEffect(() => {
    setNewChatShortcut(
      /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent) ? '⌘N' : 'Ctrl+N',
    );

    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const plainN = !event.shiftKey && event.key.toLowerCase() === 'n';
      const shiftedO = event.shiftKey && event.key.toLowerCase() === 'o';
      if (!plainN && !shiftedO) return;
      event.preventDefault();
      handleNewChat();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNewChat]);

  const handleOpenSettings = useCallback(() => {
    setSidebarOpen(false);
    setSettingsOpen(true);
  }, []);

  const handleSelectSession = useCallback(
    (id: string) => {
      abortRef.current?.abort();
      setActiveId(id);
      setError(null);
      setSidebarOpen(false);

      const session = sessions.find((s) => s.id === id);
      const modelAvailable = session?.model && models.some((m) => m.name === session.model);
      patchPrefs({
        ...(modelAvailable ? { selectedModel: session.model } : {}),
        systemPrompt: session?.systemPrompt ?? '',
      });
    },
    [sessions, models, patchPrefs],
  );

  const handleDeleteSession = useCallback(
    (id: string) => {
      if (id === activeId) abortRef.current?.abort();
      setSessions((prev) => prev.filter((s) => s.id !== id));
      setActiveId((prev) => (prev === id ? null : prev));
    },
    [activeId],
  );

  const handleClearConfirmed = useCallback((id: string) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === id ? { ...s, messages: [], updatedAt: Date.now() } : s)),
    );
  }, []);

  const handleDeleteAllSessions = useCallback(() => {
    abortRef.current?.abort();
    setSessions([]);
    setActiveId(null);
  }, []);

  const handleImportSessions = useCallback((imported: ChatSession[]) => {
    setSessions((prev) => {
      const known = new Set(prev.map((s) => s.id));
      return [...imported.filter((s) => !known.has(s.id)), ...prev];
    });
  }, []);

  const handleResetSettings = useCallback(() => {
    setPrefs({ ...DEFAULT_SETTINGS, selectedModel: selectedModelRef.current });
  }, []);

  const handleDataCleared = useCallback(() => {
    abortRef.current?.abort();
    clearAllData();
  }, []);

  const handleTestConnection = useCallback(async () => {
    await refreshModels();
    return connectionAfterRef.current === 'online';
  }, [refreshModels]);

  const permission: PermissionMode = prefs.permission ?? 'manual';

  const cyclePermission = useCallback(() => {
    if (prefsRef.current.mode === 'chat') return;
    const current = PERMISSION_MODES.indexOf(prefsRef.current.permission ?? 'manual');
    patchPrefs({ permission: PERMISSION_MODES[(current + 1) % PERMISSION_MODES.length] });
  }, [patchPrefs]);

  const commands = useMemo<SlashCommand[]>(
    () => [
      { name: 'new', description: 'Start a new chat' },
      { name: 'clear', description: 'Clear this conversation' },
      { name: 'model', arg: '<name>', description: 'Switch the model', options: models.map((m) => m.name) },
      { name: 'mode', arg: '<chat|agent>', description: 'Plain chat, or an agent that uses tools', options: ['chat', 'agent'] },
      {
        name: 'permissions',
        arg: '<mode>',
        description: 'What the agent may do without asking',
        options: PERMISSION_MODES.map((m) => m.replace('_', '-')),
      },
      { name: 'plan', description: 'Agent: read-only, investigate and propose a plan' },
      { name: 'workspace', arg: '<path>', description: 'Folder the agent works in (empty = project folder)' },
      { name: 'system', arg: '<prompt>', description: 'Set the system prompt (empty clears it)' },
      { name: 'temperature', arg: '<0-2>', description: 'Set sampling temperature' },
      { name: 'settings', description: 'Open settings' },
      { name: 'help', description: 'List all commands' },
    ],
    [models],
  );

  const handleCommand = useCallback(
    (name: string, arg: string): string | void => {
      switch (name) {
        case 'new':
          handleNewChat();
          return;
        case 'clear':
          if (!activeId) return 'Nothing to clear yet.';
          if (streaming) return 'Stop the current reply first.';
          setClearRequest(activeId);
          return;
        case 'model': {
          const query = arg.toLowerCase();
          const found =
            models.find((m) => m.name.toLowerCase() === query) ??
            models.find((m) => m.name.toLowerCase().includes(query));
          if (!query || !found) return `Unknown model "${arg}". Available: ${models.map((m) => m.name).join(', ')}`;
          patchPrefs({ selectedModel: found.name });
          return `Model: ${found.name}`;
        }
        case 'mode':
          if (arg !== 'chat' && arg !== 'agent') return 'Use /mode chat or /mode agent.';
          patchPrefs({ mode: arg });
          return `Mode: ${arg}`;
        case 'plan':
        case 'permissions': {
          const next = (name === 'plan' ? 'plan' : arg.replace('-', '_')) as PermissionMode;
          if (!PERMISSION_MODES.includes(next)) return 'Use /permissions manual, accept-edits, auto or plan.';
          patchPrefs({ permission: next, mode: 'agent' });
          return `${PERMISSION_LABELS[next].label}: ${PERMISSION_LABELS[next].hint}`;
        }
        case 'workspace':
          patchPrefs({ workspace: arg || null });
          return arg ? `Workspace: ${arg}` : 'Workspace: project folder';
        case 'system':
          patchPrefs({ systemPrompt: arg });
          return arg ? 'System prompt set.' : 'System prompt cleared.';
        case 'temperature': {
          const value = Number(arg);
          if (!arg || !Number.isFinite(value) || value < 0 || value > 2) return 'Temperature must be between 0 and 2.';
          patchPrefs({ temperature: value });
          return `Temperature: ${value}`;
        }
        case 'settings':
          handleOpenSettings();
          return;
        case 'help':
          return commands.map((c) => `/${c.name}`).join('  ');
      }
    },
    [activeId, streaming, models, commands, patchPrefs, handleNewChat, handleOpenSettings],
  );

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeId) ?? null,
    [sessions, activeId],
  );

  const sortedSessions = useMemo(
    () => [...sessions].sort((a, b) => b.updatedAt - a.updatedAt),
    [sessions],
  );

  return (
    <div className="flex h-full overflow-hidden">
      <Sidebar
        sessions={sortedSessions}
        activeId={activeId}
        streaming={streaming}
        onSelectSession={handleSelectSession}
        onNewChat={handleNewChat}
        onDeleteSession={handleDeleteSession}
        connection={connection}
        newChatShortcut={newChatShortcut}
        onOpenSettings={handleOpenSettings}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <ChatWindow
        session={activeSession}
        model={selectedModel}
        modelCount={models.length}
        streaming={streaming}
        error={error}
        connection={connection}
        connectionMessage={connectionMessage}
        onSend={handleSend}
        onStop={handleStop}
        onRegenerate={handleRegenerate}
        onClear={() => setClearRequest(activeId)}
        onRetryConnection={() => void refreshModels()}
        onDismissError={() => setError(null)}
        onOpenSidebar={() => setSidebarOpen(true)}
        hasSystemPrompt={systemPrompt.trim().length > 0}
        onOpenSettings={handleOpenSettings}
        onDecideTool={handleDecideTool}
        onNewChat={handleNewChat}
        showJson={showJson}
        enterToSend={enterToSend}
        streamEnabled={streamEnabled}
        showTimestamps={showTimestamps}
        workspaceLabel={workspace ?? 'the project folder'}
        composerExtras={{
          commands,
          onCommand: handleCommand,
          permission,
          onCyclePermission: cyclePermission,
          models,
          onSelectModel: (name: string) => patchPrefs({ selectedModel: name }),
          mode,
          onToggleMode: () => patchPrefs({ mode: mode === 'agent' ? 'chat' : 'agent' }),
          workspace,
          onWorkspaceChange: (next: string | null) => patchPrefs({ workspace: next }),
        }}
        clearTarget={clearRequest ? (sessions.find((s) => s.id === clearRequest) ?? null) : null}
        onCancelClear={() => setClearRequest(null)}
        onConfirmClear={() => {
          if (clearRequest) handleClearConfirmed(clearRequest);
          setClearRequest(null);
        }}
      />

      <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={prefs}
        onChange={patchPrefs}
        models={models}
        modelsLoading={modelsLoading}
        connection={connection}
        connectionMessage={connectionMessage}
        onTestConnection={handleTestConnection}
        sessions={sortedSessions}
        activeId={activeId}
        onImportSessions={handleImportSessions}
        onClearConversation={() => {
          if (!activeId || streaming) return;
          setSettingsOpen(false);
          setClearRequest(activeId);
        }}
        onDeleteAllSessions={handleDeleteAllSessions}
        onResetSettings={handleResetSettings}
        onDataCleared={handleDataCleared}
      />
    </div>
  );
}

function buildTitle(text: string, attachments: Attachment[] = []): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (!singleLine) return titleFromAttachments(attachments);
  if (singleLine.length <= MAX_TITLE_LENGTH) return singleLine;
  return `${singleLine.slice(0, MAX_TITLE_LENGTH).trimEnd()}…`;
}
