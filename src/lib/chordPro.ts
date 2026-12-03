export interface ChordProSegment {
  chord: string;
  lyric: string;
}

const sharpNotes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const flatNotes = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

function transposeSingleChord(chord: string, semitones: number): string {
  const match = /^([A-G](?:#|b)?)(.*)$/i.exec(chord);
  if (!match) return chord;
  const [, root, suffix] = match;
  const notes = root.includes('b') ? flatNotes : sharpNotes;
  const normalizedRoot = root[0].toUpperCase() + root.slice(1);
  const rootIndex = sharpNotes.indexOf(
    normalizedRoot.replace('Db', 'C#').replace('Eb', 'D#').replace('Gb', 'F#').replace('Ab', 'G#').replace('Bb', 'A#'),
  );
  if (rootIndex < 0) return chord;
  const nextRoot = notes[((rootIndex + semitones) % 12 + 12) % 12];
  const slashIndex = suffix.indexOf('/');
  if (slashIndex < 0) return `${nextRoot}${suffix}`;
  const bass = suffix.slice(slashIndex + 1);
  const bassMatch = /^([A-G](?:#|b)?)(.*)$/i.exec(bass);
  if (!bassMatch) return `${nextRoot}${suffix}`;
  const transposedBass: string = transposeSingleChord(bass, semitones);
  return `${nextRoot}${suffix.slice(0, slashIndex + 1)}${transposedBass}`;
}

export function transposeChordPro(chordPro: string, semitones: number) {
  if (!semitones) return chordPro;
  return chordPro.replace(/\[([^\]]+)\]/g, (_, chord: string) =>
    `[${transposeSingleChord(chord, semitones)}]`,
  );
}

export function transposeKey(key: string, semitones: number) {
  if (!key || !semitones) return key;
  return transposeSingleChord(key, semitones);
}

export function parseChordProLine(line: string): ChordProSegment[] {
  const segments: ChordProSegment[] = [];
  const pattern = /\[([^\]]+)\]/g;
  let currentChord = '';
  let textStart = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(line)) !== null) {
    const lyric = line.slice(textStart, match.index);
    if (lyric || currentChord) segments.push({ chord: currentChord, lyric });
    currentChord = match[1];
    textStart = pattern.lastIndex;
  }

  const trailingLyric = line.slice(textStart);
  if (trailingLyric || currentChord || segments.length === 0) {
    segments.push({ chord: currentChord, lyric: trailingLyric });
  }
  return segments;
}

