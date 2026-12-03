import { parseChordProLine } from '../../lib/chordPro';

interface ChordProContentProps {
  value: string;
  className?: string;
}

export function ChordProContent({ value, className = '' }: ChordProContentProps) {
  return (
    <div className={`chordpro-content ${className}`.trim()}>
      {value.split(/\r?\n/).map((line, index) => {
        const directive = /^\{(?:title|subtitle|comment|c):\s*(.*?)\s*\}$/i.exec(line);
        if (directive) {
          return <p className="chordpro-directive" key={`${index}-${line}`}>{directive[1]}</p>;
        }
        return (
          <div className="chordpro-line" key={`${index}-${line}`}>
            {parseChordProLine(line).map((segment, segmentIndex) => (
              <span className="chordpro-segment" key={`${segmentIndex}-${segment.chord}`}>
                <span className="chordpro-chord">{segment.chord || '\u00a0'}</span>
                <span className="chordpro-lyric">{segment.lyric || '\u00a0'}</span>
              </span>
            ))}
          </div>
        );
      })}
    </div>
  );
}
