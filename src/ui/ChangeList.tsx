import { Badge, Button, Checkbox, Heading, Pagination, Text, TextLink } from '@contentful/f36-components';
import { useMemo, useState } from 'react';
import type { Change, DiffPart, EntryPlan, EntryStatus } from '../engine';
import { diffWords, fieldKey, ruleById, TAGS_LOCALE } from '../engine';
import { plural, useServices } from './services';

const PER_PAGE = 25;
const STATUS: Record<EntryStatus, { label: string; variant: 'positive' | 'primary' | 'warning' }> = {
  published: { label: 'Published', variant: 'positive' },
  changed: { label: 'Changed', variant: 'primary' },
  draft: { label: 'Draft', variant: 'warning' },
};
const CAUTIONS = {
  slug: 'Changing a page address can break links to that page, so this starts unticked.',
  link: 'This is inside a link or email address. Changing it could break the link, so this starts unticked.',
};

interface Props {
  /** What to call what was found. */
  noun: [one: string, many: string];
  plans: EntryPlan[];
  isPicked: (c: Change) => boolean;
  /** Problems that only appear when several ticked changes are combined, by entry and field. */
  problems: Map<string, string>;
  onPick: (changes: Change[], on: boolean) => void;
}

const canTick = (plan: EntryPlan, c: Change) => plan.canEdit && !c.blocked;

export function ChangeList({ noun, plans, isPicked, problems, onPick }: Props) {
  const [page, setPage] = useState(0);
  const total = useMemo(() => plans.reduce((n, p) => n + p.changes.length, 0), [plans]);
  const tickable = useMemo(() => plans.flatMap((p) => p.changes.filter((c) => canTick(p, c))), [plans]);
  const shown = plans.slice(page * PER_PAGE, (page + 1) * PER_PAGE);

  return (
    <>
      <div className="sw-between sw-gap">
        <Heading as="h2" marginBottom="none">
          {plural(total, ...noun)} in {plural(plans.length, 'entry', 'entries')}
        </Heading>
        <div className="sw-actions">
          <Button size="small" variant="transparent" onClick={() => onPick(tickable, true)}>Tick all</Button>
          <Button size="small" variant="transparent" onClick={() => onPick(tickable, false)}>Untick all</Button>
        </div>
      </div>
      {shown.map((plan) => (
        <EntryCard key={plan.entryId} plan={plan} isPicked={isPicked} problems={problems} onPick={onPick} />
      ))}
      {plans.length > PER_PAGE && (
        <Pagination activePage={page} onPageChange={setPage} itemsPerPage={PER_PAGE} totalItems={plans.length} />
      )}
    </>
  );
}

function EntryCard({ plan, isPicked, problems, onPick }: Omit<Props, 'plans' | 'noun'> & { plan: EntryPlan }) {
  const { sdk } = useServices();
  const open = plan.changes.filter((c) => canTick(plan, c));
  const on = open.filter(isPicked).length;
  const status = STATUS[plan.status];
  return (
    <article className="sw-entry">
      <header>
        <Checkbox
          isChecked={on > 0 && on === open.length}
          isIndeterminate={on > 0 && on < open.length}
          isDisabled={!open.length}
          onChange={() => onPick(open, on < open.length)}
        >
          {plan.title}
        </Checkbox>
        <Text fontColor="gray600">{plan.contentTypeName}</Text>
        <Badge variant={status.variant}>{status.label}</Badge>
        <TextLink as="button" onClick={() => void sdk.navigator.openEntry(plan.entryId, { slideIn: true })}>
          Open entry
        </TextLink>
      </header>
      {!plan.canEdit && <p className="sw-change sw-why">Your role can’t edit this entry, so it will be left alone.</p>}
      {plan.changes.map((c) => (
        <ChangeRow
          key={c.id}
          change={c}
          isDisabled={!canTick(plan, c)}
          isPicked={canTick(plan, c) && isPicked(c)}
          problem={problems.get(`${plan.entryId}|${fieldKey(c.fieldId, c.locale)}`)}
          onPick={onPick}
        />
      ))}
    </article>
  );
}

function ChangeRow({ change: c, isDisabled, isPicked, problem, onPick }: { change: Change; isDisabled: boolean; isPicked: boolean; problem?: string; onPick: Props['onPick'] }) {
  const { sdk } = useServices();
  const parts = useMemo(() => partsOf(c), [c]);
  const language = c.locale === TAGS_LOCALE ? '' : (sdk.locales.names[c.locale] ?? c.locale);
  const why = c.blocked ?? (isPicked && problem ? `${problem} Untick some changes in this field.` : c.caution && CAUTIONS[c.caution]);
  // A change that can't be made has no “after” to show.
  const same = c.before === c.after || Boolean(c.mark && c.blocked);
  return (
    <div className="sw-change">
      <Checkbox isChecked={isPicked} isDisabled={isDisabled} onChange={() => onPick([c], !isPicked)}>
        {c.fieldName}
        {language && ` · ${language}`}
      </Checkbox>
      <dl className={`sw-diff${isPicked ? '' : ' sw-off'}`}>
        <dt>Before</dt>
        <dd>{parts.filter((p) => p.kind !== 'added').map((p, i) => (p.kind === 'removed' ? <del key={i}>{p.text}</del> : <span key={i}>{p.text}</span>))}</dd>
        {!same && (
          <>
            <dt>After</dt>
            <dd>{parts.filter((p) => p.kind !== 'removed').map((p, i) => (p.kind === 'added' ? <ins key={i}>{p.text}</ins> : <span key={i}>{p.text}</span>))}</dd>
          </>
        )}
      </dl>
      {why && <p className="sw-why">{why}</p>}
      {c.ruleIds && !same && (
        <Text as="p" fontColor="gray600" fontSize="fontSizeS" marginLeft="spacingL" marginTop="spacingXs">
          {c.ruleIds.map((id) => ruleById(id)?.name).join('. ')}.
        </Text>
      )}
    </div>
  );
}

const SPACING_RULES = ['hidden', 'trim', 'spaces'];
const KEEP = 70;

function partsOf(c: Change): DiffPart[] {
  let parts: DiffPart[];
  if (c.mark) {
    const { start, end, text } = c.mark;
    parts = [
      { kind: 'same', text: c.before.slice(0, start) },
      { kind: 'removed', text: c.before.slice(start, end) },
      { kind: 'added', text: text || '(removed)' },
      { kind: 'same', text: c.before.slice(end) },
    ];
  } else {
    parts = diffWords(c.before, c.after);
    if (c.ruleIds?.some((id) => SPACING_RULES.includes(id))) {
      // Spaces are invisible, so draw them where they changed.
      parts = parts.map((p) => (p.kind === 'same' ? p : { ...p, text: p.text.replace(/ /g, '·').replace(/[\u200b\u2060\ufeff]/g, '[hidden]') }));
    }
  }
  return crop(parts.filter((p) => p.text));
}

/** Shortens long unchanged stretches so the change itself stays in view. */
function crop(parts: DiffPart[]): DiffPart[] {
  return parts.map((p, i) => {
    if (p.kind !== 'same' || p.text.length <= KEEP * 2) return p;
    const start = i === 0 ? '' : p.text.slice(0, KEEP);
    const end = i === parts.length - 1 ? '' : p.text.slice(-KEEP);
    return { ...p, text: `${start}…${end}` };
  });
}
