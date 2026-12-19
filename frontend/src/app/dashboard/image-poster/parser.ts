export interface ParsedCaptionEntry {
  filename?: string;
  caption: string;
}

export interface ParsedCaptionResult {
  mode: 'csv-mapped' | 'csv-ordered' | 'delimited' | 'numbered' | 'lines';
  entries: ParsedCaptionEntry[];
}

export interface PairedPreviewItem {
  sequenceIndex: number;
  file: File;
  filename: string;
  caption: string;
  matchedBy: 'csv-filename' | 'sequence' | 'none';
}

const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|gif)$/i;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b);
}

export function isSupportedImageFilename(name: string): boolean {
  const base = name.split('/').pop()?.split('\\').pop() || name;
  if (!base || base.startsWith('.') || base.startsWith('__MACOSX') || name.includes('__MACOSX/')) {
    return false;
  }
  return IMAGE_EXT_REGEX.test(base);
}

export function stripExtension(name: string): string {
  const base = (name.split('/').pop()?.split('\\').pop() || name).trim();
  const idx = base.lastIndexOf('.');
  return idx > 0 ? base.slice(0, idx) : base;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

export function parseCaptionText(rawInput: string, filenameHint = ''): ParsedCaptionResult {
  const cleaned = rawInput.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) {
    return { mode: 'lines', entries: [] };
  }

  const isCsv =
    filenameHint.trim().toLowerCase().endsWith('.csv') ||
    /^(filename|file|image|name)\s*,\s*caption/im.test(cleaned.split('\n')[0] || '');

  if (isCsv) {
    const rows = parseCsvRows(cleaned);
    if (rows.length > 0) {
      const header = rows[0].map((h) => h.toLowerCase());
      const fileIdx = header.findIndex((h) =>
        [
          'filename',
          'file_name',
          'file name',
          'file',
          'image',
          'image_name',
          'imagename',
          'image_file',
          'photo',
          'img',
          'pic',
          'name',
        ].includes(h),
      );
      const capIdx = header.findIndex((h) =>
        [
          'caption',
          'captions',
          'text',
          'description',
          'desc',
          'post',
          'post_caption',
          'message',
          'content',
          'title',
          'body',
        ].includes(h),
      );

      if (fileIdx !== -1 && capIdx !== -1) {
        const entries = rows
          .slice(1)
          .map((r) => ({ filename: r[fileIdx] || '', caption: r[capIdx] || '' }))
          .filter((e) => e.filename || e.caption);
        return { mode: 'csv-mapped', entries };
      }

      if (capIdx !== -1) {
        const entries = rows
          .slice(1)
          .map((r) => ({ caption: r[capIdx] || '' }))
          .filter((e) => e.caption);
        return { mode: 'csv-ordered', entries };
      }

      // Headerless CSV: 2+ columns -> col0 filename/number, col1 caption; 1 column -> caption
      const hasTwoCols =
        rows[0].length >= 2 && (/\.(jpe?g|png|webp|gif)$/i.test(rows[0][0]) || /^\d+$/.test(rows[0][0]));
      if (hasTwoCols) {
        return {
          mode: 'csv-mapped',
          entries: rows.map((r) => ({ filename: r[0] || '', caption: r.slice(1).join(', ') })),
        };
      }
      return {
        mode: 'csv-ordered',
        entries: rows.map((r) => ({ caption: r[0] || '' })).filter((e) => e.caption),
      };
    }
  }

  // Delimited format (--- or === on a line)
  if (/^\s*(---|===)\s*$/m.test(cleaned)) {
    const blocks = cleaned
      .split(/\n\s*(?:---|===)\s*\n/g)
      .map((b) => b.trim())
      .filter(Boolean);
    return {
      mode: 'delimited',
      entries: blocks.map((b) => ({ caption: b.replace(/^(?:\d+[.)]\s*|#\d+\s*)/, '').trim() })),
    };
  }

  const lines = cleaned.split('\n');
  const numberedLineCount = lines.filter((l) => /^\s*(?:\d+[.)]\s+|#\d+[\s:.-]+)/.test(l)).length;

  // Numbered blocks/lines (e.g. "1. Caption..." or multiline blocks starting with "1. ...")
  if (numberedLineCount >= Math.max(2, Math.floor(lines.filter((l) => l.trim()).length * 0.4))) {
    const entries: ParsedCaptionEntry[] = [];
    let current: string[] = [];

    for (const line of lines) {
      const m = /^\s*(?:\d+[.)]\s+|#\d+[\s:.-]+)(.*)$/.exec(line);
      if (m) {
        if (current.length > 0) {
          entries.push({ caption: current.join('\n').trim() });
        }
        current = [m[1].trim()];
      } else if (current.length > 0 && line.trim()) {
        current.push(line.trim());
      }
    }
    if (current.length > 0) {
      entries.push({ caption: current.join('\n').trim() });
    }
    return { mode: 'numbered', entries: entries.filter((e) => e.caption) };
  }

  // Double-newline blocks when blank lines consistently separate entries
  const nonEmptyLineCount = lines.filter((l) => l.trim()).length;
  if (/\n\s*\n/.test(cleaned)) {
    const blocks = cleaned
      .split(/\n\s*\n+/g)
      .map((b) => b.trim())
      .filter(Boolean);
    if (blocks.length >= 2 && blocks.length >= Math.ceil(nonEmptyLineCount * 0.25)) {
      return {
        mode: 'delimited',
        entries: blocks.map((b) => ({ caption: b })),
      };
    }
  }

  // Default: 1 caption per non-empty line
  return {
    mode: 'lines',
    entries: lines
      .map((l) => l.trim())
      .filter(Boolean)
      .map((caption) => ({ caption })),
  };
}

export function pairImagesWithCaptions(
  files: File[],
  parsed: ParsedCaptionResult,
  reverseOrder = false,
): PairedPreviewItem[] {
  const sorted = [...files].sort((a, b) => naturalCompare(a.name, b.name));
  if (reverseOrder) sorted.reverse();

  if (parsed.mode === 'csv-mapped') {
    const byExact = new Map<string, string>();
    const byStem = new Map<string, string>();
    const byNumericStem = new Map<string, string>();
    for (const entry of parsed.entries) {
      const fn = (entry.filename || '').trim().toLowerCase();
      if (!fn) continue;
      if (!byExact.has(fn)) byExact.set(fn, entry.caption);
      const stem = stripExtension(fn).toLowerCase();
      if (stem && !byStem.has(stem)) byStem.set(stem, entry.caption);
      if (/^\d+$/.test(stem)) {
        const numKey = String(Number(stem));
        if (!byNumericStem.has(numKey)) byNumericStem.set(numKey, entry.caption);
      }
    }

    return sorted.map((file, idx) => {
      const lowerName = file.name.toLowerCase();
      const stem = stripExtension(lowerName);
      const numKey = /^\d+$/.test(stem) ? String(Number(stem)) : '';
      const matched =
        byExact.get(lowerName) ??
        byStem.get(stem) ??
        (numKey ? byNumericStem.get(numKey) : undefined);
      return {
        sequenceIndex: idx + 1,
        file,
        filename: file.name,
        caption: matched ?? parsed.entries[idx]?.caption ?? '',
        matchedBy: matched !== undefined ? 'csv-filename' : parsed.entries[idx] ? 'sequence' : 'none',
      };
    });
  }

  return sorted.map((file, idx) => {
    const entry = parsed.entries[idx];
    return {
      sequenceIndex: idx + 1,
      file,
      filename: file.name,
      caption: entry?.caption ?? '',
      matchedBy: entry ? 'sequence' : 'none',
    };
  });
}

export function computeDailySlots(
  startTimePkt: string,
  postsPerDay: number,
  intervalMinutes: number,
): string[] {
  const match = /^(\d{1,2}):(\d{2})$/.exec((startTimePkt || '09:00').trim());
  const startMin = match ? Number(match[1]) * 60 + Number(match[2]) : 9 * 60;
  const count = Math.min(24, Math.max(1, Number(postsPerDay) || 6));
  const gap = Math.max(5, Number(intervalMinutes) || 120);

  const slots: string[] = [];
  for (let i = 0; i < count; i++) {
    const offsetMin = i * gap;
    if (offsetMin >= 24 * 60) {
      break;
    }
    const rawMin = startMin + offsetMin;
    const isNextDay = rawMin >= 24 * 60;
    const totalMin = rawMin % (24 * 60);
    const hh24 = Math.floor(totalMin / 60);
    const mm = totalMin % 60;
    const ampm = hh24 >= 12 ? 'PM' : 'AM';
    const hh12 = hh24 % 12 === 0 ? 12 : hh24 % 12;
    slots.push(`${hh12}:${String(mm).padStart(2, '0')} ${ampm}${isNextDay ? ' (+1d)' : ''}`);
  }
  return slots;
}

export function buildAdaptiveBatches<T extends { file: File }>(
  items: T[],
  maxFiles = 4,
  maxBytes = 10 * 1024 * 1024,
): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let currentBytes = 0;

  for (const item of items) {
    const fileSize = item.file?.size || 0;
    const wouldExceedFiles = current.length >= maxFiles;
    const wouldExceedBytes = current.length > 0 && currentBytes + fileSize > maxBytes;

    if (wouldExceedFiles || wouldExceedBytes) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }

    current.push(item);
    currentBytes += fileSize;
  }

  if (current.length > 0) {
    batches.push(current);
  }

  return batches;
}

