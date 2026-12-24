import React, { useMemo, useState } from 'react';
import { TemplatePreview } from './TemplatePreview';
import { detectVariables } from '../utils/templateUtils';
import type { TemplateChannelType, TemplateEventPayload } from '../types/notificationTemplate';
import './template-preview.css';

export interface TemplatePreviewEditorProps {
  /** Initial template body */
  initialBody?: string;
  /** Initial subject (for email/discord embed title use) */
  initialSubject?: string;
  /** Initial channel */
  initialChannel?: TemplateChannelType;
  /** Initial JSON payload string */
  initialPayload?: string;
  /** Supported variables for validation */
  supportedVariables?: string[];
  /** Called when template content changes */
  onChange?: (value: { body: string; subject: string; channel: TemplateChannelType; payload: TemplateEventPayload }) => void;
}

const DEFAULT_PAYLOAD = `{
  "event_name": "contract.paused",
  "contract_id": "CABC...1234",
  "ledger": 52341009,
  "timestamp": "2026-03-26T21:05:32Z",
  "severity": "high",
  "actor": "GADMIN...XYZ"
}`;

const DEFAULT_BODY = `Alert: {{event_name}}

Contract: {{contract_id}}
Ledger: {{ledger}}
Severity: {{severity}}
Actor: {{actor}}
Time: {{timestamp}}`;

function parsePayload(input: string): { data: TemplateEventPayload; error: string | null } {
  if (!input.trim()) {
    return { data: {}, error: null };
  }
  try {
    const parsed = JSON.parse(input) as unknown;
    if (parsed === null || Array.isArray(parsed) || typeof parsed !== 'object') {
      return { data: {}, error: 'Sample event payload must be a JSON object.' };
    }
    return { data: parsed as TemplateEventPayload, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON';
    return { data: {}, error: `Invalid JSON payload: ${message}` };
  }
}

function formatDiscordMessage(subject: string | undefined, body: string): string {
  const cleanSubject = subject?.trim();
  if (cleanSubject) {
    return `**${cleanSubject}**\n${body}`;
  }
  return body;
}

/**
 * Interactive editor for notification templates.
 * Supports live preview, sample event payload JSON, variable validation,
 * and Discord notification formatting.
 */
export function TemplatePreviewEditor({
  initialBody = DEFAULT_BODY,
  initialSubject = 'Notify-Chain alert',
  initialChannel = 'discord',
  initialPayload = DEFAULT_PAYLOAD,
  supportedVariables,
  onChange,
}: TemplatePreviewEditorProps) {
  const [body, setBody] = useState(initialBody);
  const [subject, setSubject] = useState(initialSubject);
  const [channel, setChannel] = useState<TemplateChannelType>(initialChannel);
  const [payloadText, setPayloadText] = useState(initialPayload);

  const parsed = useMemo(() => parsePayload(payloadText), [payloadText]);

  const variables = useMemo(() => parsed.data, [parsed.data]);

  const detected = useMemo(() => {
    const names = [...detectVariables(body), ...(subject ? detectVariables(subject) : [])];
    return Array.from(new Set(names));
  }, [body, subject]);

  const missingVariables = useMemo(
    () => detected.filter((name) => !(name in variables)),
    [detected, variables]
  );

  const invalidVariables = useMemo(() => {
    if (!supportedVariables || supportedVariables.length === 0) return [] as string[];
    return detected.filter((name) => !supportedVariables.includes(name));
  }, [detected, supportedVariables]);

  const emitChange = (next: {
    body?: string;
    subject?: string;
    channel?: TemplateChannelType;
    payloadText?: string;
  }) => {
    const nextBody = next.body ?? body;
    const nextSubject = next.subject ?? subject;
    const nextChannel = next.channel ?? channel;
    const nextPayload = parsePayload(next.payloadText ?? payloadText).data;
    onChange?.({ body: nextBody, subject: nextSubject, channel: nextChannel, payload: nextPayload });
  };

  const previewBody = channel === 'discord' ? formatDiscordMessage(undefined, body) : body;
  const previewSubject = channel === 'discord' ? undefined : subject;
  const discordRendered = useMemo(() => {
    // Render the same interpolation result as preview by reusing TemplatePreview logic indirectly:
    // TemplatePreview handles rendering; here we just show the formatted Discord wrapper label.
    return formatDiscordMessage(subject, body);
  }, [subject, body]);

  return (
    <div className="template-preview-editor" data-testid="template-preview-editor">
      <div className="template-preview-editor__controls">
        <h3 className="template-preview-editor__title">Template editor</h3>

        <label className="template-preview-editor__label" htmlFor="template-channel">
          Channel
        </label>
        <select
          id="template-channel"
          data-testid="template-channel"
          className="template-preview-editor__input"
          value={channel}
          onChange={(e) => {
            const next = e.target.value as TemplateChannelType;
            setChannel(next);
            emitChange({ channel: next });
          }}
        >
          <option value="discord">Discord</option>
          <option value="email">Email</option>
          <option value="slack">Slack</option>
          <option value="webhook">Webhook</option>
          <option value="in_app">In-app</option>
        </select>

        <label className="template-preview-editor__label" htmlFor="template-subject">
          Subject / title {channel === 'discord' ? '(Discord message title)' : ''}
        </label>
        <input
          id="template-subject"
          data-testid="template-subject"
          className="template-preview-editor__input"
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value);
            emitChange({ subject: e.target.value });
          }}
          placeholder="Notification subject"
        />

        <label className="template-preview-editor__label" htmlFor="template-body">
          Template body
        </label>
        <textarea
          id="template-body"
          data-testid="template-body"
          className="template-preview-editor__textarea"
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            emitChange({ body: e.target.value });
          }}
          rows={10}
          placeholder="Hello {{user_name}}, ..."
        />

        <label className="template-preview-editor__label" htmlFor="template-payload">
          Sample event payload (JSON)
        </label>
        <textarea
          id="template-payload"
          data-testid="template-payload"
          className="template-preview-editor__textarea template-preview-editor__textarea--mono"
          value={payloadText}
          onChange={(e) => {
            setPayloadText(e.target.value);
            emitChange({ payloadText: e.target.value });
          }}
          rows={10}
          placeholder='{"event_name":"contract.paused"}'
        />

        {parsed.error && (
          <div className="template-preview__warning template-preview__warning--unsupported" data-testid="payload-error">
            <span className="template-preview__warning-icon">!</span>
            <div>
              <strong>Invalid sample event payload</strong>
              <p>{parsed.error}</p>
            </div>
          </div>
        )}

        {!parsed.error && (missingVariables.length > 0 || invalidVariables.length > 0) && (
          <div className="template-preview__warnings">
            {missingVariables.length > 0 && (
              <div className="template-preview__warning template-preview__warning--missing" data-testid="missing-variables">
                <strong>Missing variables:</strong> {missingVariables.join(', ')}
              </div>
            )}
            {invalidVariables.length > 0 && (
              <div className="template-preview__warning template-preview__warning--unsupported" data-testid="invalid-variables">
                <strong>Invalid/unsupported variables:</strong> {invalidVariables.join(', ')}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="template-preview-editor__preview" data-testid="template-live-preview">
        <TemplatePreview
          body={previewBody}
          subject={previewSubject}
          channelType={channel}
          variables={variables}
          supportedVariables={supportedVariables || []}
          missingVariableIndicator="[missing]"
        />

        {channel === 'discord' && (
          <div className="template-preview template-preview--discord" data-testid="discord-format-preview" style={{ marginTop: 12 }}>
            <div className="template-preview__header">
              <h3 className="template-preview__title">Discord message format</h3>
              <span className="template-preview__status-badge template-preview__status-badge--success">Discord</span>
            </div>
            <div className="template-preview__content">
              <div className="template-preview__section">
                <div className="template-preview__label">Rendered Discord payload (message content)</div>
                <pre className="template-preview__body" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
                  {discordRendered.replace(/\{\{(\w+(?:\.\w+)*)\}\}/g, (_m, key: string) => {
                    const value = (variables as Record<string, unknown>)[key];
                    return value === undefined || value === null ? '[missing]' : String(value);
                  })}
                </pre>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default TemplatePreviewEditor;
