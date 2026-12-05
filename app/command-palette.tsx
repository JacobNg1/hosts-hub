"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export type Command = {
  id: string;
  label: string;
  group: string;
  hint?: string;
  action: () => void;
};

export default function CommandPalette({ open, commands, onClose }: { open: boolean; commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setIndex(0);
    const timer = setTimeout(() => inputRef.current?.focus(), 30);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onKey);
    return () => { clearTimeout(timer); window.removeEventListener("keydown", onKey); };
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return commands;
    return commands.filter((command) => (command.label + " " + command.group + " " + (command.hint || "")).toLowerCase().includes(keyword));
  }, [commands, query]);

  useEffect(() => { setIndex(0); }, [query]);

  if (!open) return null;

  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="命令面板" onClick={(event) => event.stopPropagation()}>
        <input
          ref={inputRef}
          className="palette-input"
          placeholder="搜索分支、分区或动作…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") { event.preventDefault(); setIndex((current) => (current + 1) % Math.max(filtered.length, 1)); }
            if (event.key === "ArrowUp") { event.preventDefault(); setIndex((current) => (current - 1 + filtered.length) % Math.max(filtered.length, 1)); }
            if (event.key === "Enter") { const command = filtered[index]; if (command) { command.action(); onClose(); } }
          }}
        />
        <ul className="palette-list">
          {filtered.map((command, position) => (
            <li key={command.id}>
              <button className={"palette-item" + (position === index ? " active" : "")} onMouseEnter={() => setIndex(position)} onClick={() => { command.action(); onClose(); }}>
                <span className="palette-group">{command.group}</span>
                <span className="palette-label">{command.label}</span>
                {command.hint ? <span className="palette-hint">{command.hint}</span> : null}
              </button>
            </li>
          ))}
          {!filtered.length ? <li className="palette-empty">没有匹配的命令</li> : null}
        </ul>
        <div className="palette-foot"><kbd>↑</kbd><kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 执行 · <kbd>Esc</kbd> 关闭</div>
      </div>
    </div>
  );
}
