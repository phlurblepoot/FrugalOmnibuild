import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Camera, Crop as CropIcon, FilePlus2, ImagePlus, RotateCw, ScanLine, Trash2 } from 'lucide-react';
import { Button, Checkbox, Field, Input, Modal } from '../ui';
import { useDiscardGuard } from '../ui/useDiscardGuard';
import { fullFrame, rotateCrop, validCrop, type Crop } from './scanGeometry';
import { makeScanPdf, preparePhoto, renderPage, scanName, type ScannedPage } from './scanPdf';

type Editor = Awaited<ReturnType<typeof preparePhoto>> & { index: number };
const cornerNames = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];

function CropPreview({ editor, onChange }: { editor: Editor; onChange: (crop: Crop) => void }) {
  const { preview, ratio, photo: { crop } } = editor;
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const corner = dragging === null ? null : crop[dragging];
  const move = (i: number, x: number, y: number) => {
    const next = [...crop] as Crop;
    next[i] = { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
    if (validCrop(next)) onChange(next);
  };
  const points = crop.map(p => p.x * 100 + ',' + p.y * 100).join(' ');
  return (
    <div className="rounded-xl bg-slate-900 p-5">
      <div ref={ref} className="relative mx-auto select-none" style={{ width: 'min(100%, ' + 40 * ratio + 'dvh)' }}>
        <img alt="Original page" src={preview} draggable={false} className="block w-full" />
        <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={'M0 0 H100 V100 H0 Z M' + points + ' Z'} fill="black" fillOpacity="0.55" fillRule="evenodd" />
          <polygon points={points} stroke="#38bdf8" strokeWidth="2" fill="none" vectorEffect="non-scaling-stroke" />
        </svg>
        {crop.map((p, i) => (
          <button type="button" key={i} aria-label={cornerNames[i] + ' corner'}
            className="absolute grid size-11 -translate-x-1/2 -translate-y-1/2 cursor-move touch-none place-items-center rounded-full focus-visible:ring-2 focus-visible:ring-white"
            style={{ left: p.x * 100 + '%', top: p.y * 100 + '%' }}
            onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setDragging(i); }}
            onLostPointerCapture={() => setDragging(null)}
            onPointerMove={e => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const r = ref.current!.getBoundingClientRect();
              move(i, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
            }}
            onKeyDown={e => {
              const step = e.shiftKey ? 0.03 : 0.005;
              const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
              const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
              if (dx || dy) { e.preventDefault(); move(i, p.x + dx, p.y + dy); }
            }}>
            <span className="size-5 rounded-full border-[3px] border-white bg-sky-500 shadow-md" />
          </button>
        ))}
        {/* A finger covers the page corner. Magnify that spot on the opposite side. */}
        {corner && (
          <svg aria-hidden="true" className={'pointer-events-none absolute top-0 size-20 rounded-full border-2 border-white bg-slate-900 shadow-lg ' +
            (corner.x < 0.5 ? 'right-0' : 'left-0')} viewBox="0 0 80 80">
            <image href={preview} width={640} height={640 / ratio} x={40 - 640 * corner.x} y={40 - 640 * corner.y / ratio} />
            <path stroke="#0284c7" strokeWidth="2" d="M28 40H52 M40 28V52" />
          </svg>
        )}
      </div>
    </div>
  );
}

function initialName() {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return 'Scan ' + d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + two(d.getMinutes());
}

// Mount only while the scanner is open. No original photos leave this device.
// Native capture uses the phone's still camera and also works on a local HTTP
// install where browsers don't grant access to a getUserMedia video stream.
export const ScanPdfModal: React.FC<{ onCancel: () => void; onCreate: (file: File) => void }> = ({ onCancel, onCreate }) => {
  const [pages, setPages] = useState<ScannedPage[]>([]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const cancel = useDiscardGuard(!!editor || pages.length > 0, onCancel);
  const run = async (message: string, task: () => Promise<void>) => {
    if (busy) return;
    setError('');
    setBusy(message);
    try { await task(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not process the scan. Try again.'); }
    finally { setBusy(''); }
  };

  const choose = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void run('Finding page edges…', async () => {
      setEditor({ index: editor?.index ?? pages.length, ...await preparePhoto(file) });
    });
  };
  const changeCrop = (crop: Crop) => setEditor({ ...editor!, photo: { ...editor!.photo, crop } });
  const rotate = () => run('Rotating…', async () => {
    const { photo, index } = editor!;
    const rotated = { file: photo.file, turns: (photo.turns + 1) % 4, brighten: photo.brighten,
      crop: rotateCrop(photo.crop), detected: photo.detected ? rotateCrop(photo.detected) : null };
    setEditor({ index, ...await preparePhoto(photo.file, rotated) });
  });
  const keep = () => run('Straightening page…', async () => {
    const updated = [...pages];
    updated[editor!.index] = await renderPage(editor!.photo);
    setPages(updated);
    setEditor(null);
  });
  const movePage = (from: number, to: number) => {
    const reordered = [...pages];
    reordered.splice(to, 0, ...reordered.splice(from, 1));
    setPages(reordered);
  };
  const finish = () => run('Creating PDF…', async () => {
    const pdf = await makeScanPdf(pages, name);
    if (active.current) onCreate(pdf);
  });
  return (
    <Modal open onClose={() => { if (!busy) void cancel(); }} title={editor ? 'Crop page ' + (editor.index + 1) : 'Scan to PDF'}
      footer={editor ? <>
        <Button size="sm" variant="ghost" onClick={() => { setError(''); setEditor(null); }} disabled={!!busy}>Back</Button>
        <Button size="sm" variant="secondary" onClick={() => camera.current?.click()} disabled={!!busy}>Retake</Button>
        <Button size="sm" onClick={keep} disabled={!!busy}>Use page</Button>
      </> : <>
        <Button variant="secondary" onClick={cancel} disabled={!!busy}>Cancel</Button>
        {pages.length > 0 && <Button disabled={!!busy || !scanName(name)} onClick={finish}><FilePlus2 size={16} />Create PDF</Button>}
      </>}>
      <input hidden type="file" accept="image/*" capture="environment" ref={camera} onChange={choose} data-testid="scan-camera" />
      <input hidden type="file" accept="image/*" ref={library} onChange={choose} data-testid="scan-library" />
      {busy && <p className="mb-3 text-sm text-ink-soft" role="status">{busy}</p>}
      {error && <p className="mb-3 text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
      {editor ? (
        <div className="space-y-3">
          <p className="text-sm text-ink-soft">
            {editor.photo.detected ? 'Check the outline and drag corners to adjust it.' : 'Drag all four corners to outline the page.'}
          </p>
          <fieldset disabled={!!busy} className="min-w-0">
            <CropPreview editor={editor} onChange={changeCrop} />
            <div className="my-2 flex flex-wrap items-center justify-center gap-1">
              <Button size="sm" variant="ghost" disabled={!editor.photo.detected} onClick={() => changeCrop(editor.photo.detected!)}>
                <ScanLine size={15} />Auto
              </Button>
              <Button size="sm" variant="ghost" onClick={() => changeCrop(fullFrame)}>Full photo</Button>
              <Button size="sm" variant="ghost" onClick={rotate}><RotateCw size={15} />Rotate</Button>
            </div>
            <Checkbox label="Brighten paper and increase contrast" checked={editor.photo.brighten}
              onChange={e => setEditor({ ...editor, photo: { ...editor.photo, brighten: e.target.checked } })} />
          </fieldset>
        </div>
      ) : (
        <div className="space-y-4">
          {!pages.length ? (
            <div className="rounded-xl border border-edge bg-sunken p-6 text-center">
              <ScanLine size={40} className="mx-auto mb-3 text-accent-600 dark:text-accent-400" />
              <p className="font-medium text-ink">Keep all four corners in view</p>
              <p className="mt-1 text-sm text-ink-soft">Lay the page on a contrasting surface in even light. Add one photo per page.</p>
            </div>
          ) : (
            <Field label="PDF name" htmlFor="scan-name">
              <Input id="scan-name" value={name} maxLength={120} onChange={e => setName(e.target.value)} />
            </Field>
          )}
          <div className="flex flex-wrap gap-2">
            <Button className="grow" onClick={() => camera.current?.click()} disabled={!!busy}>
              <Camera size={16} />{pages.length ? 'Add page' : 'Take photo'}
            </Button>
            <Button className="grow" variant="secondary" onClick={() => library.current?.click()} disabled={!!busy}>
              <ImagePlus size={16} />Choose photo
            </Button>
          </div>
          {!pages.length ? <p className="text-xs text-ink-faint">Photos are cropped on this device. Only the finished PDF is shared with the app.</p> : (
            <ol className="divide-y divide-edge">
              {pages.map((page, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-1 py-2">
                  <button type="button" disabled={!!busy} aria-label={'Edit page ' + (i + 1)}
                    className="flex items-center gap-2 rounded-lg text-left text-sm text-ink hover:bg-hover"
                    onClick={() => run('Opening page…', async () => setEditor({ index: i, ...await preparePhoto(page.file, page) }))}>
                    <img alt="" src={page.thumbnail} className="h-20 w-16 rounded border border-edge object-contain" />
                    <span>Page {i + 1}<span className="mt-1 flex items-center gap-1 text-xs text-accent-600 dark:text-accent-400">
                      <CropIcon size={13} />Edit
                    </span></span>
                  </button>
                  <div className="flex">
                    <Button variant="ghost" aria-label={'Move page ' + (i + 1) + ' up'} className="!px-2.5"
                      disabled={!!busy || i === 0} onClick={() => movePage(i, i - 1)}><ArrowUp size={17} /></Button>
                    <Button variant="ghost" aria-label={'Move page ' + (i + 1) + ' down'} className="!px-2.5"
                      disabled={!!busy || i === pages.length - 1} onClick={() => movePage(i, i + 1)}><ArrowDown size={17} /></Button>
                    <Button variant="ghost" aria-label={'Remove page ' + (i + 1)} className="!px-2.5"
                      disabled={!!busy} onClick={() => setPages(pages.filter((_, j) => i !== j))}><Trash2 size={17} /></Button>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </Modal>
  );
};
