import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Dispatch, type SetStateAction, type PointerEvent } from "react";
import { dockCard, editLayout, placeCards, type Dock, type Layout, type Direction, type Divider } from "../lib/terminalCardLayout";
import { X, Copy } from "./DesignIcons";
import { middleClose } from "../lib/middleClose";

export type Card = { id: string; number: number; label: string; tooltip: string; connected: boolean; activity?: boolean };
type Props = {
  cards: Card[]; active: string; layout: Layout; setLayout: Dispatch<SetStateAction<Layout>>;
  minimized: Set<string>; zoom: string | null;
  select: (id: string) => void; minimize: (id: string) => void; restore: (id: string) => void;
  maximize: (id: string) => void; close: (id: string) => void; rename: (id: string, title?: string) => void;
  split: (id: string, direction: Direction) => void; session: (id: string, showing: boolean) => ReactNode;
};
export default function TerminalCards(props: Props) {
  const { cards, active, layout, minimized, zoom } = props;
  const viewport = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [edit, setEdit] = useState<{ id: string; title: string } | null>(null);
  const [dock, setDock] = useState<Dock | null>(null);
  const drag = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const resize = useRef<Divider | null>(null);
  const cancel = () => { drag.current = null; resize.current = null; setDock(null); };
  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") cancel(); };
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape);
    return () => { window.removeEventListener("blur", cancel); window.removeEventListener("keydown", escape); };
  }, []);
  useLayoutEffect(() => {
    const el = viewport.current!;
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const shelf = cards.filter(card => zoom ? card.id !== zoom : minimized.has(card.id));
  const placed = placeCards(zoom ?? layout, zoom ? new Set() : minimized, size.width, size.height);
  const preview = dock && placeCards(dockCard(layout, dock, "preview"), minimized, size.width, size.height).cards.get(dock.source);
  function target(e: PointerEvent): Dock | null {
    const item = drag.current;
    if (!item || !item.moved) return null;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-terminal-card]");
    if (!el || !board.current?.contains(el) || el.dataset.terminalCard === item.id) return null;
    const rect = el.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width, y = (e.clientY - rect.top) / rect.height;
    const min = Math.min(x, 1-x, y, 1-y);
    return { source: item.id, target: el.dataset.terminalCard!, edge: min === x ? "left" : min === 1-x ? "right" : min === y ? "above" : "below" };
  }
  function move(e: PointerEvent) {
    const divider = resize.current;
    if (divider && board.current) {
      const across = divider.split.direction === "right";
      const rect = board.current.getBoundingClientRect();
      const offset = across ? e.clientX - rect.left - divider.bounds.left : e.clientY - rect.top - divider.bounds.top;
      const ratio = Math.max(0, Math.min(1, offset / ((across ? divider.bounds.width : divider.bounds.height) - 6)));
      props.setLayout(tree => editLayout(tree, divider.split.id, node => typeof node === "string" ? node : { ...node, ratio }));
    }
    const item = drag.current;
    if (!item || Math.hypot(e.clientX-item.x, e.clientY-item.y) < 5 && !item.moved) return;
    item.moved = true;
    setDock(target(e));
  }
  function action(label: string, icon: ReactNode, click: () => void) {
    return <button title={label} aria-label={label} onClick={click}>{icon}</button>;
  }
  function header(card: Card, small: boolean) {
    const { id, number, label } = card;
    const open = () => zoom ? props.maximize(id) : props.restore(id);
    return <div className="terminal-card-header" onMouseUp={e => middleClose(e, () => props.close(id))} onAuxClick={e => middleClose(e, () => props.close(id))}>
      {edit?.id === id ? <input autoFocus aria-label={`Rename terminal ${number}`} className="terminal-tab-rename" value={edit.title}
        onFocus={e => e.target.select()} onChange={e => setEdit({ id, title: e.target.value })}
        onBlur={() => { props.rename(id, edit.title.trim() || undefined); setEdit(null); }}
        onKeyDown={e => { if (e.nativeEvent.isComposing) return; if (e.key === "Escape") setEdit(null); if (e.key === "Enter") e.currentTarget.blur(); }} /> :
        <button className="terminal-card-title" title={card.tooltip}
          onClick={small ? open : undefined}
          onDoubleClick={() => setEdit({ id, title: label })}
          onKeyDown={e => { if (e.key === "F2") setEdit({ id, title: label }); }}
          onPointerDown={e => {
            if (e.button !== 0 || small || zoom) return;
            drag.current = { id, x: e.clientX, y: e.clientY, moved: false };
            e.currentTarget.setPointerCapture(e.pointerId);
          }} onPointerMove={move} onPointerCancel={cancel} onLostPointerCapture={cancel} onPointerUp={e => {
            const destination = target(e);
            if (destination) {
              const branch = crypto.randomUUID();
              props.setLayout(tree => dockCard(tree, destination, branch));
            }
            cancel();
          }}>
          <span className={`terminal-tab-dot ${card.activity ? "terminal-output-dot" : ""}`} data-connected={card.connected} />
          <span className="terminal-tab-label">{label}</span>
        </button>}
      {small ? action(zoom ? "Switch to terminal" : "Expand terminal", <Copy size={13}/>, open) : <>
        {action("Split right", <SplitIcon/>, () => props.split(id, "right"))}
        {action("Split below", <SplitIcon horizontal/>, () => props.split(id, "below"))}
        {action("Minimize terminal", <span>−</span>, () => props.minimize(id))}
        {action(zoom ? "Restore layout" : "Maximize terminal", zoom ? <Copy size={13}/> : <span>□</span>, () => props.maximize(id))}
      </>}
      {action(`Close terminal ${number}`, <X size={13}/>, () => props.close(id))}
    </div>;
  }
  return <>
    <div ref={viewport} className="terminal-card-viewport"><div ref={board} className="terminal-card-board" style={placed.bounds}>
      {cards.map(card => {
        const rect = placed.cards.get(card.id);
        return <section key={card.id} data-terminal-card={card.id} className={`terminal-card ${active === card.id ? "selected" : ""}`}
          style={rect ?? { display: "none" }} onFocusCapture={() => props.select(card.id)} onPointerDownCapture={() => props.select(card.id)}>
          {rect && header(card, false)}
          <div className="local-terminal-session">{props.session(card.id, !!rect)}</div>
        </section>;
      })}
      {placed.dividers.map(divider => <div key={divider.split.id} className="terminal-card-divider" role="separator"
        aria-label="Resize terminal cards" aria-orientation={divider.split.direction === "right" ? "vertical" : "horizontal"}
        style={divider.rect} onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); resize.current = divider; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={move} onPointerUp={cancel} onPointerCancel={cancel} onLostPointerCapture={cancel}/>)}
      {preview && <div className="terminal-dock-preview" style={preview}/>}
    </div></div>
    {shelf.length > 0 && <div className="terminal-card-shelf">{shelf.map(card =>
      <div key={card.id} data-minimized-terminal={card.id}>{header(card, true)}</div>)}</div>}
  </>;
}
function SplitIcon({ horizontal = false }: { horizontal?: boolean }) {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"><rect x="2" y="2" width="12" height="12" rx="2"/><path d={horizontal ? "M2 8h12" : "M8 2v12"}/></svg>;
}
