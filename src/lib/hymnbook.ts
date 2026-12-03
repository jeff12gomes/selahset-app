import type { Hymn } from '../types/hymn';

export function hymnToChordPro(hymn: Hymn) {
  return hymn.blocos
    .map((block, index) => {
      const verse = block.tipo === 'refrao'
        ? '{comment:Refrão}'
        : `{comment:Estrofe ${hymn.blocos.slice(0, index + 1).filter((part) => part.tipo === 'estrofe').length}}`;
      return `${verse}\n${block.linhas.join('\n')}`;
    })
    .join('\n\n');
}
