export interface HymnTopic {
  grupo: string;
  subgrupo: string;
}

export interface HymnBlock {
  tipo: string;
  linhas: string[];
}

export interface Hymn {
  numero: number;
  secao: string;
  titulo: string;
  autor: string | null;
  ano: number | null;
  tom: string | null;
  titulo_original: string | null;
  referencia_biblica: string | null;
  outros_hinarios: Array<{ sigla: string; numero: string }>;
  assuntos: HymnTopic[];
  blocos: HymnBlock[];
  cifra: Record<string, unknown> | null;
}

export interface Hymnbook {
  versao_fonte: string;
  total: number;
  assuntos: Array<HymnTopic & { total: number }>;
  musicas: Hymn[];
}
