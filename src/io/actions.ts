import { compileToSvg } from '../svg/compile';
import { importSvgText } from '../svg/import';
import { validateSvgForRona } from '../svg/validate';
import { formatBytes } from '../model/assets';
import { useEditor } from '../state/store';
import { usePlayback } from '../state/playback';
import { downloadText, pickFile, pickTextFile, safeFileName } from './files';
import { prepareImageFile } from './imageImport';

export function newProjectAction(): void {
  const { doc, newProject, setToast } = useEditor.getState();
  if ((doc.elements.length || doc.tracks.length) && !window.confirm('Mulai proyek baru? Perubahan yang belum disimpan akan hilang.')) {
    return;
  }
  newProject();
  usePlayback.getState().stop();
  setToast({ kind: 'info', text: 'Proyek baru dibuat.' });
}

export async function openProjectAction(): Promise<void> {
  const file = await pickTextFile('.svgm.json,.json,application/json');
  if (!file) return;
  try {
    const parsed = JSON.parse(file.text) as unknown;
    useEditor.getState().loadProject(parsed as never);
    usePlayback.getState().stop();
    useEditor.getState().setToast({ kind: 'success', text: `Proyek "${file.name}" dibuka.` });
  } catch (err) {
    useEditor.getState().setToast({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal membuka proyek.' });
  }
}

export function saveProjectAction(): void {
  const state = useEditor.getState();
  const project = state.toProjectFile();
  downloadText(safeFileName(state.projectName, '.svgm.json'), JSON.stringify(project, null, 2), 'application/json');
  state.setToast({ kind: 'success', text: 'Proyek disimpan (.svgm.json).' });
}

export async function importSvgAction(): Promise<void> {
  const file = await pickTextFile('.svg,image/svg+xml');
  if (!file) return;
  try {
    const result = importSvgText(file.text);
    useEditor.getState().replaceDoc(result.doc, result.warnings);
    usePlayback.getState().stop();
  } catch (err) {
    useEditor.getState().setToast({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal mengimpor SVG.' });
  }
}

export async function importImageAction(): Promise<void> {
  const file = await pickFile('.png,.jpg,.jpeg,image/png,image/jpeg');
  if (!file) return;
  const state = useEditor.getState();
  try {
    const prepared = await prepareImageFile(file);
    const res = useEditor.getState().addImageAsset(prepared.asset);
    if (!res) throw new Error('Gagal menambahkan layer gambar.');
    const asset = res.asset;
    const mimeLabel = (m: string) => m.replace('image/', '').toUpperCase();
    const fromLabel = `${mimeLabel(prepared.convertedFrom)} ${prepared.asset.originalWidth}×${prepared.asset.originalHeight}`;
    const toLabel = `${mimeLabel(asset.mime)} ${asset.width}×${asset.height}`;
    const saved = prepared.originalSize - prepared.finalSize;
    const ratio = prepared.originalSize > 0 ? Math.round((saved / prepared.originalSize) * 100) : 0;
    const sizeLabel = `${formatBytes(prepared.originalSize)} → ${formatBytes(prepared.finalSize)}${saved > 0 ? ` (−${ratio}%)` : ''}`;
    const msg = res.reused
      ? `Gambar diimpor · asset pool dedupe (${toLabel} · ${sizeLabel})`
      : `Gambar diimpor: ${fromLabel} → ${toLabel} · ${sizeLabel}`;
    useEditor.getState().setToast({ kind: 'success', text: msg });
  } catch (err) {
    state.setToast({
      kind: 'error',
      text: err instanceof Error ? err.message : 'Gagal mengimpor gambar.',
    });
  }
}

export function exportSvgText(): string {
  return compileToSvg(useEditor.getState().doc);
}

export function exportSvgAction(): void {
  const state = useEditor.getState();
  const svg = compileToSvg(state.doc);
  const validation = validateSvgForRona(svg);
  downloadText(safeFileName(state.projectName, '.svg'), svg, 'image/svg+xml');
  if (validation.issues.some((i) => i.level === 'error')) {
    state.setToast({
      kind: 'error',
      text: 'SVG diekspor, tetapi ada masalah kompatibilitas RONA.',
      details: validation.issues.map((i) => `${i.level === 'error' ? '✕' : '!'} ${i.message}`),
    });
  } else if (validation.issues.length) {
    state.setToast({
      kind: 'info',
      text: 'SVG diekspor dan kompatibel RONA (dengan catatan).',
      details: validation.issues.map((i) => `! ${i.message}`),
    });
  } else {
    state.setToast({ kind: 'success', text: 'SVG diekspor dan lolos validasi RONA.' });
  }
}

export function validateAction(): void {
  const state = useEditor.getState();
  const svg = compileToSvg(state.doc);
  const validation = validateSvgForRona(svg);
  if (validation.ok && !validation.issues.length) {
    state.setToast({ kind: 'success', text: 'Valid: semua animasi memakai subset SMIL yang didukung RONA.' });
  } else {
    state.setToast({
      kind: validation.ok ? 'info' : 'error',
      text: validation.ok ? 'Valid dengan catatan.' : 'Tidak valid untuk runtime RONA.',
      details: validation.issues.map((i) => `${i.level === 'error' ? '✕' : '!'} ${i.message}`),
    });
  }
}

export function copySvgAction(): void {
  const state = useEditor.getState();
  const svg = compileToSvg(state.doc);
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(svg)
      .then(() => state.setToast({ kind: 'success', text: 'SVG disalin ke clipboard.' }))
      .catch(() => state.setToast({ kind: 'error', text: 'Clipboard tidak tersedia.' }));
  } else {
    state.setToast({ kind: 'error', text: 'Clipboard tidak tersedia.' });
  }
}
