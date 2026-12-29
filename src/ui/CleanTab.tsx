import { Button, Checkbox, Heading, Note, Paragraph, Text, TextLink } from '@contentful/f36-components';
import { useEffect, useState } from 'react';
import type { Rule, RuleGroup, RunSummary, Scope, SpaceTag } from '../engine';
import { cleanEntry, RULES } from '../engine';
import type { Settings } from '../contentful/settings';
import { DROPPED, refitScope, ScopeFields } from './ScopeFields';
import { messageOf, useServices } from './services';
import type { Job } from './Workflow';
import { Workflow } from './Workflow';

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

export function CleanTab({ again, onBusy }: { again?: RunSummary; onBusy: (b: boolean) => void }) {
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

  // A rule counts as previewed once a run with it is in the history.
  useEffect(() => {
    if (job) return;
    history.list().then(
      (runs) => setPreviewed(new Set(runs.filter((r) => r.kind === 'clean').flatMap((r) => r.ruleIds))),
      () => undefined,
    );
  }, [history, job]);
  useEffect(() => {
    sdk.access.canEditAppConfig().then(setCanConfigure, () => undefined);
  }, [sdk]);

  const chosen = RULES.filter((r) => ruleIds.includes(r.id));
  const canSkipReview = chosen.length > 0 && chosen.every((r) => r.group === 'tidy' && previewed.has(r.id));

  const start = async (withoutReview: boolean) => {
    setError(null);
    let tags: SpaceTag[] = [];
    if (ruleIds.includes('tags')) {
      try {
        tags = await space.tags();
      } catch (e) {
        setError(`The space’s tags couldn’t be read. ${messageOf(e)}`);
        return;
      }
    }
    const options = {
      ruleIds,
      standards: settings.standards,
      scope: { ...scope, excludedFields: settings.excludedFields },
      dateFields: settings.dateFields,
      tags,
      defaultLocale: sdk.locales.default,
    };
    setJob({
      kind: 'clean',
      title: chosen.length === 1 ? chosen[0].name : `${chosen.length} clean-ups`,
      ruleIds,
      setup: { scope },
      contentTypes: scope.contentTypes?.length ? scope.contentTypes : types.map((t) => t.id),
      withoutReview,
      find: (entry, type) => cleanEntry(entry, type, options),
    });
  };
  const toggle = (id: string) => setRuleIds((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]));
  const someNotReady = RULES.some((r) => !isReady(r));

  return (
    <Workflow job={job} onBusy={onBusy} onReset={() => setJob(null)}>
      {error && <Note variant="negative" className="sw-gap">{error}</Note>}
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
      <ScopeFields scope={scope} onChange={setScope} />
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
