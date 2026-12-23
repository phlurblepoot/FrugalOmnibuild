// src/pages/project/issues/IssueEditor.tsx
import React, { useState } from 'react';
import {
  Issue, saveIssue, getIssue, setIssueStatus, addIssuePhoto, removeIssuePhoto, getSettings, fetchFileBlob, sendIssue,
  addIssueAttachment, updateIssueAttachment, removeIssueAttachment,
} from '../../../utils/store';
import { useToast } from '../../../components/Toast';
import { Button, Field, Input, Modal, Textarea } from '../../../components/ui';
import { DocumentActionsBar } from '../../../components/documents/DocumentActionsBar';
import { PhotoDropCard } from '../../../components/documents/PhotoDropCard';
import { PdfAttachmentsCard } from '../../../components/documents/PdfAttachmentsCard';
import { useCollabEditing } from '../../../hooks/useCollabEditing';
import { useItemEmailDefaults } from '../../../hooks/useItemEmailDefaults';
import { itemSendPayload } from '../../../utils/itemSend';
import { EditPresenceBanner } from '../../../components/EditPresenceBanner';
import { IssueStatusPill, ISSUE_STATUS_META } from '../../../components/ui/IssueStatusPill';
import { buildIssuePdf } from './issuePdf';
import { IssueTypeSelect } from './IssueTypeSelect';
import { appendAttachedPdfs } from '../../../utils/pdfAttachments';
import { hexToRgb, invertImageDataUrl } from '../../../utils/documentLetterhead';
import { useDiscardGuard } from '../../../components/ui/useDiscardGuard';
import { loadPdfPhoto, type PdfPhoto } from '../../../utils/pdfPhotos';

export const IssueEditor: React.FC<{
  issue: Issue;
  projectId: string;
  projectName: string;
  contractor?: string | null;
  onClose: () => void;
  /** keepMounted: refresh the record without re-keying this editor — the
   *  document bar's save-then-generate flow dies if the modal remounts
   *  underneath it. */
  onSaved: (opts?: { keepMounted?: boolean }) => void;
}> = ({ issue, projectId, projectName, contractor, onClose, onSaved }) => {
  const { toast } = useToast();
  const [title, setTitle] = useState(issue.title ?? '');
  const [issueType, setIssueType] = useState(issue.issueType ?? 'general');
  const [occurredOn, setOccurredOn] = useState(issue.occurredOn ?? '');
  const [location, setLocation] = useState(issue.location ?? '');
  const [description, setDescription] = useState(issue.description ?? '');
  const [saving, setSaving] = useState(false);

  const dirty = title.trim() !== (issue.title ?? '') || description !== (issue.description ?? '')
    || issueType !== (issue.issueType ?? 'general') || occurredOn !== (issue.occurredOn ?? '')
    || location.trim() !== (issue.location ?? '');
  const requestClose = useDiscardGuard(dirty, onClose);
  const padded = String(issue.number).padStart(3, '0');
  // One name for the stored document and the email attachment — they upsert
  // onto the same document row, so a differing name would flip the stored name
  // depending on which ran last.
  const pdfFileName = `ISS-${padded}.pdf`;

  const collab = useCollabEditing({
    type: 'issue',
    id: issue.id,
    isDirty: () => dirty,
    onFresh: onSaved,
  });

  // Email defaults: resolved recipient, always-CC, header-email options.
  const emailDefaults = useItemEmailDefaults('issue', projectId);

  const dropPhoto = async (fileId: string) => {
    try { await removeIssuePhoto(issue.id, fileId); onSaved(); } catch { toast('Failed to remove photo', { type: 'error' }); }
  };

  // Built from the SAVED issue, never the typed-in draft: the bar commits
  // first, so re-reading the record here is what keeps a generated report and
  // the issue it claims to represent from drifting apart (photos included — an
  // upload that landed after this editor mounted is on the saved record, not
  // on the prop). A failed re-read throws on purpose — the bar then reports
  // the failure and keeps the existing document, rather than quietly storing
  // pre-save bytes and marking them current.
  const buildIssueBytes = async (headerEmail?: string): Promise<Uint8Array | ArrayBuffer> => {
    const saved = await getIssue(issue.id);
    if (!saved) throw new Error('Issue not found');
    const settings = await getSettings();
    let logoDataUrl: string | undefined = settings.logoUrl || undefined;
    if (logoDataUrl && !logoDataUrl.startsWith('data:')) {
      const blob = await (await fetch(logoDataUrl)).blob();
      logoDataUrl = await new Promise<string>(r => { const fr = new FileReader(); fr.onload = () => r(fr.result as string); fr.readAsDataURL(blob); });
    }
    if (logoDataUrl && settings.invertLogoOnDocuments === 'true') {
      logoDataUrl = await invertImageDataUrl(logoDataUrl);
    }
    // fetch each photo (authenticated content endpoint), turned upright for the PDF
    const photos: PdfPhoto[] = [];
    for (const p of saved.photos) {
      try {
        const photo = await loadPdfPhoto(await fetchFileBlob(p.fileId));
        if (photo) photos.push(photo);
      } catch { /* skip */ }
    }
    const bytes = buildIssuePdf({
      issue: saved,
      projectName: projectName,
      contractor: contractor,
      photos,
      letterhead: {
        brandRgb: hexToRgb(settings.companyBrandColor || '#99CB38'),
        company: {
          name: settings.companyName || settings.appName,
          phone: settings.companyPhone,
          email: settings.companyEmail,
          address: settings.companyAddress,
        },
        logoDataUrl,
      },
      headerEmail: headerEmail || undefined,
    });
    // Attached PDFs go last, after the photo pages, in attachment order.
    return appendAttachedPdfs(bytes, saved.attachments);
  };

  const handleSave = async (opts?: { keepMounted?: boolean }) => {
    // Thrown rather than returned so the document bar's save-first step can
    // tell a refused save from a successful one.
    if (!title.trim()) { toast('A title is required', { type: 'warning' }); throw new Error('A title is required'); }
    setSaving(true);
    try {
      await saveIssue(issue.id, {
        ...issue,
        ...(collab.keepMineVersion !== null ? { version: collab.keepMineVersion } : {}),
        title: title.trim(), description: description || null,
        issueType, occurredOn: occurredOn || null, location: location.trim() || null,
      });
      toast('Issue saved', { type: 'success' });
      // A "Keep mine" save adopted a foreign version number; only a remount
      // clears it, otherwise the next save would post a stale version.
      onSaved({ keepMounted: opts?.keepMounted === true && collab.keepMineVersion === null });
    } catch (e) {
      toast(e instanceof Error && e.name === 'ConflictError' ? 'Issue changed elsewhere — reopen it' : 'Save failed', { type: 'error' });
      throw e;
    } finally { setSaving(false); }
  };

  // The bar saves before it generates, so `false` here means "don't build".
  const saveForDocument = async (): Promise<boolean> => {
    try { await handleSave({ keepMounted: true }); return true; } catch { return false; }
  };

  const cycleStatus = async () => {
    if (dirty) {
      toast('Save your changes before changing status', { type: 'warning' });
      return;
    }
    const next = issue.status === 'open' ? 'sent' : issue.status === 'sent' ? 'resolved' : 'open';
    try { await setIssueStatus(issue.id, next); onSaved(); } catch { toast('Status update failed', { type: 'error' }); }
  };

  return (
    <Modal open onClose={onClose} dirty={dirty} title={`ISS-${padded}`} width="lg"
      footer={<>
        <div className="mr-auto">
          <DocumentActionsBar
            source={{ sourceType: 'issue', sourceId: issue.id }}
            kind="issue-report"
            format="pdf"
            projectId={projectId}
            fileName={pdfFileName}
            build={async ({ headerEmail }) => new Blob([await buildIssueBytes(headerEmail)], { type: 'application/pdf' })}
            dirty={dirty}
            save={saveForDocument}
            updatedAt={issue.updatedAt}
            size="sm"
            send={{
              blockedReason: emailDefaults.sendBlockedReason,
              composer: {
                title: 'Send issue report',
                defaultTo: emailDefaults.defaultTo || undefined,
                defaultCc: emailDefaults.defaultCc || undefined,
                defaultBcc: emailDefaults.defaultBcc || undefined,
                defaultSubject: `Issue Report ISS-${padded} — ${projectName}`,
                defaultBody: `Hello,\n\nPlease find attached Issue Report ISS-${padded}${issue.title ? ' — ' + issue.title : ''} for ${projectName}.\n\nThank you.`,
                headerEmailOptions: emailDefaults.headerEmailOptions.length ? emailDefaults.headerEmailOptions : undefined,
                defaultHeaderEmail: emailDefaults.defaultHeaderEmail || undefined,
              },
              sendFn: async (fileId, req) => {
                const result = await sendIssue(issue.id, { ...itemSendPayload(req), fileId });
                // The send stamps the issue 'sent' server-side.
                onSaved({ keepMounted: true });
                return result;
              },
            }}
          />
        </div>
        <Button variant="secondary" onClick={() => void requestClose()}>Close</Button>
        <Button onClick={() => { void handleSave().catch(() => {}); }} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
      </>}
    >
      <EditPresenceBanner state={collab} />
      <div className="mb-3 flex items-center gap-2">
        <button onClick={cycleStatus} title="Click to advance status"><IssueStatusPill status={issue.status} /></button>
        <span className="text-xs text-ink-faint">{Object.values(ISSUE_STATUS_META).map(m => m.label).join(' → ')}</span>
      </div>
      <Field label="Title" htmlFor="iss-title"><Input id="iss-title" value={title} onChange={e => setTitle(e.target.value)} /></Field>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Issue type" htmlFor="iss-type">
          <IssueTypeSelect id="iss-type" value={issueType} onChange={setIssueType} />
        </Field>
        <Field label="Date of incident" htmlFor="iss-date">
          <Input id="iss-date" type="date" value={occurredOn} onChange={e => setOccurredOn(e.target.value)} />
        </Field>
      </div>
      <div className="mt-3">
        <Field label="Location on site" htmlFor="iss-location">
          <Input id="iss-location" value={location} maxLength={200} onChange={e => setLocation(e.target.value)} placeholder="Building, floor, room or grid line" />
        </Field>
      </div>
      <div className="mt-3">
        <Field label="Description" htmlFor="iss-desc" hint="Include the time, witnesses, impact on work, actions taken and who was notified.">
          <Textarea id="iss-desc" value={description} onChange={e => setDescription(e.target.value)} rows={4} />
        </Field>
      </div>
      <PhotoDropCard
        title="Photos"
        emptyText="No photos. Add before/during/after shots from the field."
        testId="issue"
        photos={issue.photos}
        upload={{ kind: 'issue-photo', projectId, sourceType: 'issue', sourceId: issue.id }}
        initialProjectIds={[projectId]}
        link={fileId => addIssuePhoto(issue.id, fileId)}
        onRemove={dropPhoto}
        onDone={onSaved}
      />
      <PdfAttachmentsCard
        attachments={issue.attachments}
        projectId={projectId}
        documentName="issue report"
        testId="issue"
        link={fileId => addIssueAttachment(issue.id, fileId)}
        update={(fileId, patch) => updateIssueAttachment(issue.id, fileId, patch)}
        remove={fileId => removeIssueAttachment(issue.id, fileId)}
        onChanged={onSaved}
      />
    </Modal>
  );
};
