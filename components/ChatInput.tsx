'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  ClipboardList,
  FileText,
  Folder,
  Hand,
  Loader2,
  PencilLine,
  Plus,
  Square,
  X,
  Zap,
} from 'lucide-react';
import {
  ATTACHMENT_ACCEPT,
  MAX_ATTACHMENTS,
  readAttachment,
} from '@/lib/attachments';
import { formatBytes, shortenModelName } from '@/lib/format';
import { parseCommand, slashMenu, type SlashCommand } from '@/lib/commands';
import type { AgentMode, Attachment, OllamaModel, PermissionMode } from '@/types';

export const PERMISSION_LABELS: Record<PermissionMode, { label: string; hint: string }> = {
  manual: { label: 'Ask before changes', hint: 'Every edit and command waits for your approval' },
  accept_edits: { label: 'Accept edits', hint: 'File edits run at once; commands still ask' },
  auto: { label: 'Auto', hint: 'Runs everything except destructive commands without asking' },
  plan: { label: 'Plan', hint: 'Read-only: the agent investigates and proposes a plan' },
};

const MAX_HEIGHT_PX = 168;

export interface ChatInputProps {
  onSubmit: (text: string, attachments: Attachment[]) => void;
  onStop: () => void;
  streaming: boolean;
  disabled?: boolean;
  placeholder?: string;
  modelLabel?: string | null;
  models?: OllamaModel[];
  onSelectModel?: (name: string) => void;
  mode?: AgentMode;
  onToggleMode?: () => void;
  workspace?: string | null;
  onWorkspaceChange?: (workspace: string | null) => void;
  /** When false, Enter inserts a newline and Shift+Enter / Ctrl+Enter sends. */
  enterToSend?: boolean;
  commands?: SlashCommand[];
  /** Runs a slash command; the returned text is shown under the composer. */
  onCommand?: (name: string, arg: string) => string | void;
  /** Agent permission mode; omit to hide the mode switch (chat mode). */
  permission?: PermissionMode;
  onCyclePermission?: () => void;
}

export default function ChatInput({
  onSubmit,
  onStop,
  streaming,
  disabled = false,
  placeholder = 'Send a message…',
  modelLabel,
  models,
  onSelectModel,
  mode,
  onToggleMode,
  workspace,
  onWorkspaceChange,
  enterToSend = true,
  commands = [],
  onCommand,
  permission,
  onCyclePermission,
}: ChatInputProps) {
  const [value, setValue] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [reading, setReading] = useState(0);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const menu = menuDismissed ? [] : slashMenu(value, commands);
  const activeIndex = Math.min(menuIndex, Math.max(menu.length - 1, 0));

  useEffect(() => {
    setMenuIndex(0);
    setMenuDismissed(false);
  }, [value]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const resize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;

    el.style.height = 'auto';
    const next = Math.min(el.scrollHeight, MAX_HEIGHT_PX);
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT_PX ? 'auto' : 'hidden';
  }, []);

  useEffect(() => {
    resize();
  }, [value, resize]);

  useEffect(() => {
    if (!streaming && !disabled) textareaRef.current?.focus();
  }, [streaming, disabled]);

  const addFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setAttachError(null);

      const remaining = MAX_ATTACHMENTS - attachments.length;
      if (remaining <= 0) {
        setAttachError(`You can attach up to ${MAX_ATTACHMENTS} files per message.`);
        return;
      }

      const accepted = files.slice(0, remaining);
      if (files.length > remaining) {
        setAttachError(
          `Only ${remaining} more ${remaining === 1 ? 'file fits' : 'files fit'} in this message.`,
        );
      }

      setReading((count) => count + accepted.length);
      const results = await Promise.allSettled(accepted.map((file) => readAttachment(file)));
      setReading((count) => Math.max(0, count - accepted.length));

      const added: Attachment[] = [];
      for (const result of results) {
        if (result.status === 'fulfilled') {
          added.push(result.value);
        } else {
          setAttachError(
            result.reason instanceof Error ? result.reason.message : 'Could not attach that file.',
          );
        }
      }
      if (added.length > 0) {
        setAttachments((prev) => {
          const known = new Set(prev.map((attachment) => attachment.id));
          return [...prev, ...added.filter((attachment) => !known.has(attachment.id))].slice(
            0,
            MAX_ATTACHMENTS,
          );
        });
      }
    },
    [attachments.length],
  );

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((attachment) => attachment.id !== id));
    setAttachError(null);
  }, []);

  const runCommand = useCallback(
    (text: string): boolean => {
      const parsed = onCommand ? parseCommand(text, commands) : null;
      if (!parsed || !onCommand) return false;
      const feedback = onCommand(parsed.name, parsed.arg);
      setNotice(feedback || null);
      setValue('');
      return true;
    },
    [commands, onCommand],
  );

  const submit = useCallback(() => {
    const text = value.trim();
    if (attachments.length === 0 && runCommand(text)) return;
    if ((!text && attachments.length === 0) || streaming || disabled || reading > 0) return;
    onSubmit(text, attachments);
    setValue('');
    setAttachments([]);
    setAttachError(null);
  }, [value, attachments, streaming, disabled, reading, onSubmit, runCommand]);

  const pickMenuItem = (index: number) => {
    const item = menu[index];
    if (!item) return;
    if (item.complete) runCommand(item.value);
    else setValue(item.value);
    textareaRef.current?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Tab' && event.shiftKey && onCyclePermission) {
      event.preventDefault();
      onCyclePermission();
      return;
    }
    if (menu.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setMenuIndex((activeIndex + step + menu.length) % menu.length);
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        setValue(menu[activeIndex].value);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuDismissed(true);
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey && !composingRef.current) {
        event.preventDefault();
        pickMenuItem(activeIndex);
        return;
      }
    }
    if (event.key !== 'Enter') return;
    if (composingRef.current || event.nativeEvent.isComposing) return;

    // Enter-to-send (default): Enter sends, Shift+Enter breaks the line.
    // Otherwise: Enter breaks the line, Shift/Ctrl/Meta+Enter sends.
    const sends = enterToSend
      ? !event.shiftKey
      : event.shiftKey || event.ctrlKey || event.metaKey;
    if (!sends) return;

    event.preventDefault();
    submit();
  };

  const canSend =
    (value.trim().length > 0 || attachments.length > 0) && !streaming && !disabled && reading === 0;

  return (
    <div className="relative mx-auto w-full max-w-3xl">
      {menu.length > 0 ? (
        <div
          role="listbox"
          aria-label="Commands"
          className="thin-scrollbar absolute inset-x-0 bottom-full z-20 mb-2 max-h-72 overflow-y-auto rounded-xl border border-line bg-surface-raised p-1 shadow-calm-md animate-scale-in"
        >
          {menu.map((item, index) => (
            <button
              key={item.key}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              onMouseEnter={() => setMenuIndex(index)}
              onMouseDown={(event) => {
                event.preventDefault();
                pickMenuItem(index);
              }}
              className={`flex w-full items-baseline gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                index === activeIndex ? 'bg-surface-hover text-ink' : 'text-ink-secondary'
              }`}
            >
              <span className="shrink-0 font-mono font-medium text-ink">{item.label}</span>
              {item.hint ? <span className="shrink-0 font-mono text-xs text-ink-muted">{item.hint}</span> : null}
              <span className="min-w-0 flex-1 truncate text-xs text-ink-muted">{item.description}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div
        className={`composer px-2.5 pb-2.5 pt-1.5 ${
          dragging ? 'border-accent bg-accent-soft/40' : ''
        }`}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          setDragging(false);
          void addFiles(Array.from(event.dataTransfer.files));
        }}
      >
        {attachments.length > 0 ? (
          <div className="flex flex-wrap gap-2 px-1 pb-2 pt-1">
            {attachments.map((attachment) => (
              <PendingAttachment
                key={attachment.id}
                attachment={attachment}
                onRemove={() => removeAttachment(attachment.id)}
              />
            ))}
          </div>
        ) : null}

        {attachError ? (
          <p className="px-1 pb-1.5 text-2xs leading-5 text-danger" role="alert">
            {attachError}
          </p>
        ) : null}

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files);
            if (files.length === 0) return;
            event.preventDefault();
            void addFiles(files);
          }}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
          rows={1}
          disabled={disabled}
          placeholder={placeholder}
          aria-label="Message"
          className="thin-scrollbar block max-h-[168px] min-h-[52px] w-full resize-none border-0 bg-transparent px-2 pb-1 pt-2 text-[15.5px] leading-6 text-ink placeholder:text-ink-muted focus:outline-none focus:ring-0 disabled:cursor-not-allowed disabled:opacity-60"
        />

        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          accept={ATTACHMENT_ACCEPT}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            void addFiles(files);
          }}
        />

        {/* Toolbar: what the message is (attachments, agent, permissions, folder) on the left; who answers and send on the right. */}
        <div className="flex items-center gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={streaming || disabled || reading > 0 || attachments.length >= MAX_ATTACHMENTS}
            aria-label="Attach files or images"
            title="Attach images, PDF, DOCX, XLSX, CSV or code files"
            className="focus-ring flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line text-ink-secondary transition-colors duration-150 hover:bg-surface-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            {reading > 0 ? (
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
          </button>

          {mode && onToggleMode ? (
            <button
              type="button"
              onClick={onToggleMode}
              aria-pressed={mode === 'agent'}
              title={mode === 'agent' ? 'Agent on: the model can read, edit and run code' : 'Turn on the agent'}
              className={`focus-ring flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors duration-150 ${
                mode === 'agent'
                  ? 'border-agent/30 bg-agent-soft text-agent'
                  : 'border-line text-ink-secondary hover:bg-surface-hover hover:text-ink'
              }`}
            >
              <Bot className="h-3.5 w-3.5" />
              Agent
            </button>
          ) : null}

          {mode === 'agent' && permission && onCyclePermission ? (
            <button
              type="button"
              onClick={onCyclePermission}
              title={`${PERMISSION_LABELS[permission].hint}. Click or Shift+Tab to switch`}
              aria-label={`Permissions: ${PERMISSION_LABELS[permission].label}. Switch`}
              className="focus-ring hidden h-8 items-center gap-1.5 rounded-full px-2.5 text-xs text-ink-secondary transition-colors duration-150 hover:bg-surface-hover hover:text-ink sm:flex"
            >
              <PermissionIcon mode={permission} />
              {PERMISSION_LABELS[permission].label}
            </button>
          ) : null}

          {mode === 'agent' && onWorkspaceChange ? (
            <WorkspaceChip workspace={workspace ?? null} onChange={onWorkspaceChange} />
          ) : null}

          <div className="ml-auto flex items-center gap-1">
            {models && onSelectModel ? (
              <ModelPicker models={models} selected={modelLabel ?? null} onSelect={onSelectModel} />
            ) : null}

            {streaming ? (
              <button
                type="button"
                onClick={onStop}
                aria-label="Stop generating"
                title="Stop generating"
                className="focus-ring flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-canvas transition-transform duration-150 active:scale-95"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={submit}
                disabled={!canSend}
                aria-label="Send message"
                title="Send message"
                className="focus-ring flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-accent-fg transition-[transform,background-color,opacity] duration-150 hover:bg-accent-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ArrowUp className="h-4 w-4" strokeWidth={2.25} />
              </button>
            )}
          </div>
        </div>
      </div>

      {notice ? (
        <p className="mt-2 text-center text-xs text-ink-secondary" aria-live="polite">
          {notice}
        </p>
      ) : null}
    </div>
  );
}

function PendingAttachment({
  attachment,
  onRemove,
}: {
  attachment: Attachment;
  onRemove: () => void;
}) {
  const removeButton = (
    <button
      type="button"
      onClick={onRemove}
      aria-label={`Remove ${attachment.name}`}
      title={`Remove ${attachment.name}`}
      className="focus-ring flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface/95 text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink"
    >
      <X className="h-3 w-3" />
    </button>
  );

  if (attachment.kind === 'image' && attachment.dataUrl) {
    return (
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={attachment.dataUrl}
          alt={attachment.name}
          title={attachment.name}
          className="h-16 w-16 rounded-md border border-line object-cover"
        />
        <div className="absolute -right-1.5 -top-1.5">{removeButton}</div>
      </div>
    );
  }

  return (
    <div className="flex max-w-[15rem] items-center gap-2 rounded-md border border-line bg-surface-sunken py-1 pl-2 pr-1">
      <FileText className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
      <span
        className="min-w-0 flex-1 truncate text-xs text-ink-secondary"
        title={attachment.name}
      >
        {attachment.name}
      </span>
      <span className="shrink-0 text-2xs tabular-nums text-ink-muted">
        {formatBytes(attachment.size)}
      </span>
      {removeButton}
    </div>
  );
}

/** Closes a popover on an outside click or Escape. */
function useDismiss(ref: React.RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [ref, open, close]);
}

const POPOVER =
  'animate-scale-in absolute bottom-full z-30 mb-2 rounded-xl border border-line bg-surface-raised p-1 shadow-calm-md';

function PermissionIcon({ mode }: { mode: PermissionMode }) {
  const Icon = { manual: Hand, accept_edits: PencilLine, auto: Zap, plan: ClipboardList }[mode];
  return <Icon className={`h-3.5 w-3.5 ${mode === 'auto' ? 'text-accent' : ''}`} aria-hidden />;
}

function ModelPicker({
  models,
  selected,
  onSelect,
}: {
  models: OllamaModel[];
  selected: string | null;
  onSelect: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={models.length === 0}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="focus-ring flex h-8 max-w-[180px] items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:bg-surface-hover hover:text-ink disabled:opacity-50"
      >
        <span className="truncate">{selected ? shortenModelName(selected) : 'Choose model'}</span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open ? (
        <div role="listbox" aria-label="Model" className={`${POPOVER} right-0 w-64`}>
          <div className="thin-scrollbar max-h-64 overflow-y-auto">
            {models.map((m) => (
              <button
                key={m.name}
                type="button"
                role="option"
                aria-selected={m.name === selected}
                onClick={() => {
                  onSelect(m.name);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface-hover"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">{shortenModelName(m.name)}</span>
                  <span className="block truncate text-2xs text-ink-muted">
                    {[m.parameterSize, m.quantization, m.size ? formatBytes(m.size) : null].filter(Boolean).join(' · ')}
                  </span>
                </span>
                {m.name === selected ? <Check className="h-4 w-4 shrink-0 text-accent" /> : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function WorkspaceChip({
  workspace,
  onChange,
}: {
  workspace: string | null;
  onChange: (workspace: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(workspace ?? '');
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);

  const name = workspace ? workspace.replace(/[/\\]+$/, '').split(/[/\\]/).pop() || workspace : 'Project folder';
  const save = () => {
    onChange(draft.trim() || null);
    setOpen(false);
  };

  return (
    <div ref={ref} className="relative min-w-0">
      <button
        type="button"
        onClick={() => {
          setDraft(workspace ?? '');
          setOpen((v) => !v);
        }}
        title={workspace ? `Workspace: ${workspace}` : 'Workspace: the project folder'}
        className="focus-ring flex h-8 min-w-0 items-center gap-1.5 rounded-full px-2.5 text-xs text-ink-secondary transition-colors duration-150 hover:bg-surface-hover hover:text-ink"
      >
        <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="max-w-[120px] truncate font-mono text-[11.5px]">{name}</span>
      </button>
      {open ? (
        <form
          className={`${POPOVER} left-0 w-80 p-3`}
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <label htmlFor="workspace-path" className="block text-xs font-medium text-ink">
            Workspace folder
          </label>
          <p className="mt-0.5 text-2xs leading-4 text-ink-muted">
            The agent can only read and change files inside it. Empty means the project folder.
          </p>
          <input
            id="workspace-path"
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            spellCheck={false}
            placeholder="~/projects/my-app"
            className="field mt-2 font-mono text-xs"
          />
          <div className="mt-2.5 flex justify-end gap-1.5">
            <button type="button" onClick={close} className="btn btn-sm btn-ghost">
              Cancel
            </button>
            <button type="submit" className="btn btn-sm btn-primary">
              Use folder
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
