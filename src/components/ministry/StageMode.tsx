import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Minus, Plus, X } from 'lucide-react';
import { SelahSetLogo } from '../brand/SelahSetLogo';
import { ChordProContent } from './ChordProContent';
import { transposeChordPro } from '../../lib/chordPro';

export interface StageCue {
  id: string;
  type: 'song' | 'moment';
  title: string;
  artist?: string;
  originalKey?: string;
  targetKey?: string;
  bpm?: number;
  chordPro?: string;
  duration?: number;
  notes?: string;
}

interface StageModeProps {
  items: StageCue[];
  initialIndex?: number;
  onClose: () => void;
}

function semitonesBetween(from: string, to: string) {
  const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const normalize = (note: string) =>
    note.replace('Db', 'C#').replace('Eb', 'D#').replace('Gb', 'F#').replace('Ab', 'G#').replace('Bb', 'A#');
  const root = (key: string) => /^([A-G](?:#|b)?)/i.exec(key)?.[1] ?? '';
  const fromIndex = notes.indexOf(normalize(root(from)));
  const toIndex = notes.indexOf(normalize(root(to)));
  return fromIndex < 0 || toIndex < 0 ? 0 : (toIndex - fromIndex + 12) % 12;
}

export function StageMode({ items, initialIndex = 0, onClose }: StageModeProps) {
  const [index, setIndex] = useState(initialIndex);
  const [scrollSpeed, setScrollSpeed] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const current = items[index];

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') setIndex((value) => Math.max(0, value - 1));
      if (event.key === 'ArrowRight') setIndex((value) => Math.min(items.length - 1, value + 1));
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [items.length, onClose]);

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
  }, [index]);

  useEffect(() => {
    if (!scrollSpeed) return;
    const timer = window.setInterval(() => {
      if (contentRef.current) contentRef.current.scrollTop += scrollSpeed / 4;
    }, 50);
    return () => window.clearInterval(timer);
  }, [scrollSpeed]);

  if (!current) return null;

  const offset =
    current.type === 'song' && current.originalKey && current.targetKey
      ? semitonesBetween(current.originalKey, current.targetKey)
      : 0;

  return (
    <div className="stage-mode" role="dialog" aria-modal="true" aria-label="Modo Palco">
      <header className="stage-mode-header">
        <SelahSetLogo variant="icon" className="stage-brand" />
        <div>
          <span>{current.type === 'song' ? 'MODO PALCO' : 'ROTEIRO DO CULTO'}</span>
          <strong>{index + 1} / {items.length}</strong>
        </div>
        <button className="stage-close-button" onClick={onClose} aria-label="Fechar Modo Palco">
          <X size={22} />
        </button>
      </header>
      <main className="stage-mode-content" ref={contentRef}>
        <div className="stage-song-heading">
          <span>{current.type === 'song' ? current.artist || 'Repertório do ministério' : 'Próximo momento'}</span>
          <h1>{current.title}</h1>
          <div className="stage-song-meta">
            {current.type === 'song' && current.targetKey && <span>Tom: {current.targetKey}</span>}
            {current.type === 'song' && current.bpm && <span>{current.bpm} BPM</span>}
            {current.type === 'moment' && current.duration && <span>{current.duration} min</span>}
          </div>
        </div>
        {current.type === 'song' ? (
          <ChordProContent value={transposeChordPro(current.chordPro ?? '', offset)} className="stage-lyrics" />
        ) : (
          <p className="stage-moment-notes">{current.notes || 'Momento do culto'}</p>
        )}
      </main>
      <footer className="stage-mode-footer">
        <button
          className="stage-nav-button"
          onClick={() => setIndex((value) => Math.max(0, value - 1))}
          disabled={index === 0}
        >
          <ArrowLeft size={18} /> Anterior
        </button>
        <label className="stage-autoscroll">
          <span>Auto-scroll {scrollSpeed === 0 ? 'desligado' : `${scrollSpeed}×`}</span>
          <button onClick={() => setScrollSpeed((value) => Math.max(0, value - 1))} aria-label="Diminuir auto-scroll" disabled={scrollSpeed === 0}>
            <Minus size={13} />
          </button>
          <input
            type="range"
            min="0"
            max="12"
            value={scrollSpeed}
            onChange={(event) => setScrollSpeed(Number(event.target.value))}
            aria-label="Velocidade do auto-scroll"
          />
          <button onClick={() => setScrollSpeed((value) => Math.min(12, value + 1))} aria-label="Aumentar auto-scroll" disabled={scrollSpeed === 12}>
            <Plus size={13} />
          </button>
        </label>
        <button
          className="stage-nav-button stage-next-button"
          onClick={() => setIndex((value) => Math.min(items.length - 1, value + 1))}
          disabled={index === items.length - 1}
        >
          Próxima Música <ArrowRight size={18} />
        </button>
      </footer>
    </div>
  );
}
