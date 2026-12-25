export function downloadText(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const file = input.files?.[0] ?? null;
      input.remove();
      resolve(file);
    });
    document.body.appendChild(input);
    input.click();
  });
}

export function pickTextFile(accept: string): Promise<{ name: string; text: string } | null> {
  return pickFile(accept).then((file) => (file ? file.text().then((text) => ({ name: file.name, text })) : null));
}

export function safeFileName(name: string, ext: string): string {
  const base = (name || 'Untitled').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ');
  return base.toLowerCase().endsWith(ext.toLowerCase()) ? base : `${base}${ext}`;
}
