import { Button, Checkbox, Heading, Note, Paragraph, Text, TextLink } from '@contentful/f36-components';
import { useEffect, useState } from 'react';
import type { Rule, RuleGroup, RunSummary, Scope, SpaceTag } from '../engine';
import { cleanEntry, inScope, RULES } from '../engine';
import type { Settings } from '../contentful/settings';
import { Arrive } from './Arrive';
import { DROPPED, refitScope, ScopeFields } from './ScopeFields';
import { messageOf, plural, useServices } from './services';
import type { Job } from './Workflow';
import { Workflow } from './Workflow';
import { ProgressPanel, useWork } from './work';

const GROUPS: { id: RuleGroup; name: string; about: string }[] = [
  { id: 'tidy', name: 'Tidy up', about: 'Safe fixes that never change the meaning. After you have previewed one once, it can run without a review.' },
  { id: 'consistent', name: 'Make consistent', about: 'These follow your team’s own standards, so you review every change.' },
];

const NEEDS: Record<NonNullable<Rule['needs']>, { ready: (s: Settings) => boolean; text: string }> = {
  names: { ready: (s) => s.standards.names.length > 0, text: 'Add your approved names in Settings to use this.' },
  tags: { ready: (s) => s.standards.tags.length > 0, text: 'Add your approved tags in Settings to use this.' },
  words: { ready: (s) => s.standards.words.length > 0, text: 'Add your preferred words in Settings to use this.' },
  dateFields: { ready: (s) => s.dateFields.length > 0, text: 'Choose which fields hold dates in Settings to use this.' },
};

/** What each clean-up would change on its own. */
interface Report {
  counts: Map<string, { changes: number; entries: number }>;
  checked: number;
  cutShort: boolean;
}

export function CleanTab({ again, isOpen, onBusy }: { again?: RunSummary; isOpen: boolean; onBusy: (b: boolean) => void }) {
  const { sdk, space, history, types, settings } = useServices();
  const isReady = (r: Rule) => !r.needs || NEEDS[r.needs].ready(settings);
  const [ruleIds, setRuleIds] = useState<string[]>(() =>
    RULES.filter((r) => (again ? again.ruleIds.includes(r.id) && isReady(r) : r.group === 'tidy')).map((r) => r.id),
  );
  const [refit] = useState(() => refitScope(again?.setup?.scope ?? {}, types, settings.excludedFields, sdk.locales.available));
  const [scope, setScope] = useState<Scope>(refit.scope);
  const [job, setJob] = useState<Job | null>(null);
  const [previewed, setPreviewed] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [canConfigure, setCanConfigure] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const work = useWork();
  const isChecking = Boolean(work.busy);
  useEffect(() => onBusy(isChecking), [isChecking, onBusy]);

  // A rule counts as previewed once a run with it is in the history.
  useEffect(() => {
    if (job || !isOpen) return;
    history.list().then(
      (runs) => setPreviewed(new Set(runs.filter((r) => r.kind === 'clean').flatMap((r) => r.ruleIds))),
      () => undefined,
    );
  }, [history, job, isOpen]);
  useEffect(() => {
    sdk.access.canEditAppConfig().then(setCanConfigure, () => undefined);
  }, [sdk]);

  const chosen = RULES.filter((r) => ruleIds.includes(r.id));
  const canSkipReview = chosen.length > 0 && chosen.every((r) => r.group === 'tidy' && previewed.has(r.id));

  const typeIds = scope.contentTypes?.length ? scope.contentTypes : types.map((t) => t.id);
  const optionsFor = (tags: SpaceTag[]) => ({
    standards: settings.standards,
    scope: { ...scope, excludedFields: settings.excludedFields },
    dateFields: settings.dateFields,
    tags,
    defaultLocale: sdk.locales.default,
  });

  const check = () => {
    // A run that failed earlier must not start again when its part of the screen returns.
    setJob(null);
    setError(null);
    void work.start('Checking your content', async (onProgress, shouldStop) => {
      setReport(null);
      let rules = RULES.filter(isReady);
      let tags: SpaceTag[] = [];
      // Without the tags, the other clean-ups can still be checked.
      if (rules.some((r) => r.id === 'tags')) tags = await space.tags().catch(() => ((rules = rules.filter((r) => r.id !== 'tags')), []));
      const options = optionsFor(tags);
      const byId = new Map(types.map((t) => [t.id, t]));
      const counts: Report['counts'] = new Map(rules.map((r) => [r.id, { changes: 0, entries: 0 }]));
      let checked = 0;
      await space.scan(
        typeIds,
        (entry) => {
          const type = byId.get(entry.sys.contentType.sys.id);
          if (!type || !inScope(entry, options.scope)) return;
          checked++;
          for (const [id, count] of counts) {
            const n = cleanEntry(entry, type, { ...options, ruleIds: [id] })?.changes.filter((c) => !c.blocked).length ?? 0;
            count.changes += n;
            if (n) count.entries++;
          }
        },
        (done, total) => onProgress({ done, total }),
        shouldStop,
      );
      setReport({ counts, checked, cutShort: shouldStop() });
    });
  };

  const start = async (withoutReview: boolean, ids = ruleIds) => {
    setError(null);
    let tags: SpaceTag[] = [];
    if (ids.includes('tags')) {
      try {
        tags = await space.tags();
      } catch (e) {
        setError(`The space’s tags couldn’t be read. ${messageOf(e)}`);
        return;
      }
    }
    const options = { ...optionsFor(tags), ruleIds: ids };
    const rules = RULES.filter((r) => ids.includes(r.id));
    setJob({
      kind: 'clean',
      title: rules.length === 1 ? rules[0].name : `${rules.length} clean-ups`,
      ruleIds: ids,
      setup: { scope },
      contentTypes: typeIds,
      withoutReview,
      find: (entry, type) => cleanEntry(entry, type, options),
    });
  };
  const toggle = (id: string) => setRuleIds((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]));
  const someNotReady = RULES.some((r) => !isReady(r));

  const foundBy = (id: string) => {
    const count = report?.counts.get(id);
    if (!count) return null;
    return { found: count.changes > 0, text: count.changes ? `${plural(count.changes, 'change')} in ${plural(count.entries, 'entry', 'entries')}` : 'Nothing to change' };
  };

  if (work.busy) return <ProgressPanel work={work} />;
  return (
    <Workflow job={job} isOpen={isOpen} onBusy={onBusy} onReset={() => setJob(null)} onSaved={() => setReport(null)}>
      {(error ?? work.error) && <Note variant="negative" className="sw-gap">{error ?? work.error}</Note>}
      {report ? (
        <Arrive>
          <Note className="sw-gap" variant={report.cutShort ? 'warning' : 'primary'}>
            {report.cutShort ? 'You stopped early, so there may be more than this. ' : ''}
            {plural(report.checked, 'entry was', 'entries were')} checked. Each clean-up shows what it would change on its own. Nothing has been changed yet.
          </Note>
        </Arrive>
      ) : (
        <div className="sw-between sw-gap">
          <Text>Not sure where to start? See how much each clean-up would change.</Text>
          <Button size="small" onClick={check}>Check my content</Button>
        </div>
      )}
      <div className="sw-two">
        {GROUPS.map((g) => (
          <section key={g.id} style={{ marginBottom: 24 }}>
            <Heading as="h2" marginBottom="spacing2Xs">{g.name}</Heading>
            <Paragraph fontColor="gray600">{g.about}</Paragraph>
            {RULES.filter((r) => r.group === g.id).map((r) => (
              <div key={r.id} className="sw-rule">
                <Checkbox isChecked={ruleIds.includes(r.id)} isDisabled={!isReady(r)} onChange={() => toggle(r.id)}>
                  {r.name}
                </Checkbox>
                {foundBy(r.id) && (
                  <div className="sw-found">
                    <b>{foundBy(r.id)!.text}</b>
                    {foundBy(r.id)!.found && (
                      <TextLink as="button" aria-label={`Show them: ${r.name}`} onClick={() => void start(false, [r.id])}>Show them</TextLink>
                    )}
                  </div>
                )}
                <small>{isReady(r) ? `${r.example[0]} → ${r.example[1]}` : NEEDS[r.needs!].text}</small>
              </div>
            ))}
            {g.id === 'consistent' && someNotReady && (
              canConfigure
                ? <TextLink as="button" onClick={() => void sdk.navigator.openAppConfig()}>Open Settings</TextLink>
                : <Text fontColor="gray600">Only an admin can change Settings.</Text>
            )}
          </section>
        ))}
      </div>
      {refit.dropped && <Note variant="warning" className="sw-gap">{DROPPED}</Note>}
      <ScopeFields scope={scope} onChange={(s) => { setScope(s); setReport(null); }} />
      <div className="sw-actions">
        <Button variant="primary" isDisabled={!chosen.length} onClick={() => void start(false)}>Preview changes</Button>
        {canSkipReview && <Button onClick={() => void start(true)}>Save without a preview</Button>}
      </div>
      {canSkipReview && (
        <Text as="p" fontColor="gray600" marginTop="spacingXs">
          You’ve previewed these before, so you can save them right away. Nothing is published, and you can undo it.
        </Text>
      )}
    </Workflow>
  );
}
