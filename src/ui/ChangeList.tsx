import { Badge, Button, Checkbox, Heading, Pagination, Select, Text, TextInput, TextLink } from '@contentful/f36-components';
import { memo, useDeferredValue, useMemo, useState } from 'react';
import type { Change, DiffPart, EntryPlan, EntryStatus } from '../engine';
import { diffWords, fieldKey, isAddressChange, onlyRemoves, ruleById, TAGS_LOCALE } from '../engine';
import { Arrive } from './Arrive';
import { plainId } from '../contentful/space';
import { downloadCsv } from './csv';
import { openItem, plural, useServices } from './services';

const PER_PAGE = 25;
const STATUS: Record<EntryStatus, { label: string; variant: 'positive' | 'primary' | 'warning' }> = {
  published: { label: 'Published', variant: 'positive' },
  changed: { label: 'Changed', variant: 'primary' },
  draft: { label: 'Draft', variant: 'warning' },
};
const CAUTIONS = {
  slug: 'Changing a page address can break links to that page.',
  format: 'Part of this phrase looks different, for example half in bold. The new words will all look like its longest part.',
  link: 'This is inside a link or email address. Changing it could break the link.',
};

interface Props {
  /** What to call what was found. */
  noun: [one: string, many: string];
  plans: EntryPlan[];
  isPicked: (c: Change) => boolean;
  /** Problems that only appear when several ticked changes are combined, by field. */
  problemsOf: (plan: EntryPlan) => Map<string, string>;
  /** Changes of this entry that will be saved, shown here or not. */
  readyOf: (plan: EntryPlan) => Set<string>;
  onPick: (changes: Change[], on: boolean) => void;
}

const canTick = (plan: EntryPlan, c: Change) => plan.canEdit && !c.blocked;

type Show = 'all' | 'ticked' | 'unticked' | 'address' | 'blocked';
const SHOWS: { id: Show; name: string }[] = [
  { id: 'all', name: 'All results' },
  { id: 'ticked', name: 'Ticked' },
  { id: 'unticked', name: 'Not ticked' },
  { id: 'address', name: 'Page and link addresses' },
  { id: 'blocked', name: 'Can’t be changed' },
];
const NO_FILTER = { text: '', type: '', locale: '', show: 'all' as Show };

export function ChangeList({ noun, plans, isPicked, problemsOf, readyOf, onPick }: Props) {
  const { sdk } = useServices();
  const [page, setPage] = useState(0);
  const [typed, setFilter] = useState(NO_FILTER);
  // Typing stays quick in a very long list, and the results follow.
  const filter = useDeferredValue(typed);
  const set = (patch: Partial<typeof filter>) => {
    setFilter({ ...typed, ...patch });
    setPage(0);
  };
  const typeNames = useMemo(() => [...new Map(plans.map((p) => [p.contentTypeId, p.contentTypeName]))].sort((a, b) => a[1].localeCompare(b[1])), [plans]);
  const locales = useMemo(() => [...new Set(plans.flatMap((p) => p.changes.map((c) => c.locale)))].filter((l) => l !== TAGS_LOCALE), [plans]);

  const isFiltered = Object.values(filter).some((v) => v && v !== 'all');
  // Ticking a box must not make its row vanish, so ticks count as they were when the filter was chosen.
  const pickedThen = useMemo(() => (filter.show === 'ticked' || filter.show === 'unticked' ? isPicked : null), [filter.show]);
  const matching = useMemo(() => {
    if (!isFiltered) return plans;
    const text = filter.text.trim().toLowerCase();
    return plans.flatMap((p) => {
      if (filter.type && p.contentTypeId !== filter.type) return [];
      const inTitle = text && p.title.toLowerCase().includes(text);
      const changes = p.changes.filter(
        (c) =>
          (!filter.locale || c.locale === filter.locale) &&
          (!text || inTitle || c.before.toLowerCase().includes(text) || c.fieldName.toLowerCase().includes(text)) &&
          (filter.show === 'all' ||
            (filter.show === 'address' && isAddressChange(c)) ||
            (filter.show === 'blocked' && !canTick(p, c)) ||
            (filter.show === 'ticked' && canTick(p, c) && pickedThen!(c)) ||
            (filter.show === 'unticked' && canTick(p, c) && !pickedThen!(c))),
      );
      return changes.length ? [{ ...p, changes }] : [];
    });
  }, [plans, filter, isFiltered, pickedThen]);

  const total = useMemo(() => matching.reduce((n, p) => n + p.changes.length, 0), [matching]);
  const tickable = useMemo(() => matching.flatMap((p) => p.changes.filter((c) => canTick(p, c))), [matching]);
  const safe = useMemo(() => tickable.filter((c) => !isAddressChange(c)), [tickable]);
  const hidden = useMemo(() => {
    if (!isFiltered) return 0;
    const shownIds = new Map(matching.map((p) => [p.entryId, new Set(p.changes.map((c) => c.id))]));
    let n = 0;
    for (const p of plans) for (const id of readyOf(p)) if (!shownIds.get(p.entryId)?.has(id)) n++;
    return n;
  }, [isFiltered, plans, matching, readyOf]);
  const shown = matching.slice(page * PER_PAGE, (page + 1) * PER_PAGE);
  const risky = tickable.length - safe.length;
  const language = (l: string) => sdk.locales.names[l] ?? l;

  const share = () =>
    downloadCsv('swaperoo-preview', [
      ['Entry', 'Content type', 'Entry ID', 'Field', 'Language', 'Before', 'After', 'Ticked', 'Note'],
      ...matching.flatMap((p) =>
        p.changes.map((c) => [p.title, p.contentTypeName, plainId(p.entryId), c.fieldName, c.locale === TAGS_LOCALE ? '' : language(c.locale), c.before, c.blocked ? '' : c.after, canTick(p, c) && isPicked(c) ? 'Yes' : 'No', p.canEdit ? (c.blocked ?? '') : 'Your role can’t edit this entry']),
      ),
    ]);

  return (
    <>
      <div className="sw-between sw-gap">
        <Arrive>
          <Heading as="h2" marginBottom="none">
            {plural(total, ...noun)} in {plural(matching.length, 'entry', 'entries')}
          </Heading>
        </Arrive>
        <div className="sw-actions">
          <Button size="small" variant="transparent" onClick={share}>Download this list</Button>
          <Button size="small" variant="transparent" isDisabled={!safe.length} onClick={() => onPick(safe, true)}>Tick all</Button>
          <Button size="small" variant="transparent" isDisabled={!tickable.length} onClick={() => onPick(tickable, false)}>Untick all</Button>
        </div>
      </div>
      <div className="sw-filters">
        <TextInput size="small" aria-label="Filter by words" placeholder="Filter by title, field or words" value={typed.text} onChange={(e) => set({ text: e.target.value })} />
        <Select size="small" aria-label="Filter by content type" value={typed.type} onChange={(e) => set({ type: e.target.value })}>
          <Select.Option value="">All content types</Select.Option>
          {typeNames.map(([id, name]) => <Select.Option key={id} value={id}>{name}</Select.Option>)}
        </Select>
        <Select size="small" aria-label="Filter by language" value={typed.locale} onChange={(e) => set({ locale: e.target.value })}>
          <Select.Option value="">All languages</Select.Option>
          {locales.map((l) => <Select.Option key={l} value={l}>{language(l)}</Select.Option>)}
        </Select>
        <Select size="small" aria-label="Show" value={typed.show} onChange={(e) => set({ show: e.target.value as Show })}>
          {SHOWS.map((s) => <Select.Option key={s.id} value={s.id}>{s.name}</Select.Option>)}
        </Select>
      </div>
      {hidden > 0 && (
        <Text as="p" marginBottom="spacingS">
          {plural(hidden, 'ticked change is', 'ticked changes are')} hidden by these filters and will be saved too.
        </Text>
      )}
      {risky > 0 && filter.show !== 'address' && (
        <Text as="p" fontColor="gray600" marginBottom="spacingS">
          “Tick all” leaves out {plural(risky, 'page or link address', 'page and link addresses')}. Review those on their own under “Page and link addresses”.
        </Text>
      )}
      {filter.show === 'address' && risky > 0 && (
        <div className="sw-gap">
          <Button size="small" onClick={() => onPick(tickable, true)}>Tick {plural(risky, 'address', 'addresses')}</Button>
        </div>
      )}
      {!matching.length && <Text as="p" marginBottom="spacingM">Nothing matches these filters.</Text>}
      {shown.map((plan) => (
        <EntryCard key={plan.entryId} plan={plan} isPicked={isPicked} problemsOf={problemsOf} onPick={onPick} />
      ))}
      {matching.length > PER_PAGE && (
        <Pagination activePage={page} onPageChange={setPage} itemsPerPage={PER_PAGE} totalItems={matching.length} />
      )}
    </>
  );
}

function EntryCard({ plan, isPicked, problemsOf, onPick }: Omit<Props, 'plans' | 'noun' | 'readyOf'> & { plan: EntryPlan }) {
  const { sdk } = useServices();
  const open = plan.changes.filter((c) => canTick(plan, c));
  const on = open.filter(isPicked).length;
  const safe = open.filter((c) => !isAddressChange(c));
  const allSafeOn = safe.length > 0 ? safe.every(isPicked) : on === open.length;
  const problems = problemsOf(plan);
  const status = STATUS[plan.status];
  return (
    <article className="sw-entry">
      <header>
        <Checkbox
          isChecked={on > 0 && on === open.length}
          isIndeterminate={on > 0 && on < open.length}
          isDisabled={!open.length}
          onChange={() => (allSafeOn ? onPick(open, false) : onPick(safe.length ? safe : open, true))}
        >
          {plan.title}
        </Checkbox>
        <Text fontColor="gray600">{plan.contentTypeName}</Text>
        <Badge variant={status.variant}>{status.label}</Badge>
        <TextLink as="button" onClick={() => openItem(sdk, plan.entryId)}>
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
          problem={problems.get(fieldKey(c.fieldId, c.locale))}
          onPick={onPick}
        />
      ))}
    </article>
  );
}

/** Memoized, because one tick redraws the list and a page can hold hundreds of rows. */
const ChangeRow = memo(function ChangeRow({ change: c, isDisabled, isPicked, problem, onPick }: { change: Change; isDisabled: boolean; isPicked: boolean; problem?: string; onPick: Props['onPick'] }) {
  const { sdk } = useServices();
  const parts = useMemo(() => partsOf(c), [c]);
  const language = c.locale === TAGS_LOCALE ? '' : (sdk.locales.names[c.locale] ?? c.locale);
  const why = c.blocked ?? (isPicked && problem ? `${problem} Untick some changes in this field.` : c.caution && CAUTIONS[c.caution]);
  // A change that can't be made has no “after” to show.
  const same = c.before === c.after || Boolean(c.mark && c.blocked);
  // Until it is ticked, a removal is only a place where the words are used.
  const isFind = !isPicked && onlyRemoves(c);
  return (
    <div className="sw-change">
      <Checkbox isChecked={isPicked} isDisabled={isDisabled} onChange={() => onPick([c], !isPicked)}>
        {c.fieldName}
        {language && ` · ${language}`}
      </Checkbox>
      <dl className={`sw-diff${isPicked ? '' : ' sw-off'}`}>
        <dt>{isFind ? 'Found' : 'Before'}</dt>
        <dd>{parts.filter((p) => p.kind !== 'added').map((p, i) => (p.kind === 'removed' ? (isFind ? <mark key={i}>{p.text}</mark> : <del key={i}>{p.text}</del>) : <span key={i}>{p.text}</span>))}</dd>
        {!same && !isFind && (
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
});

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
      parts = parts.map((p) => (p.kind === 'same' ? p : { ...p, text: p.text.replace(/ /g, '·').replace(/[\u200b\u200c\u2060\ufeff]/g, '[hidden]') }));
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
