import { Button, Flex, List, Modal, Note, Paragraph, Spinner, Text } from '@contentful/f36-components';
import { useEffect, useRef, useState } from 'react';
import type { UsedBy } from '../contentful/space';
import { messageOf, plural, useServices } from './services';

export interface Confirm {
  title: string;
  action: string;
  /** Plain sentences about what happens. */
  lines: string[];
  /** Entries that will go live. Leave empty when nothing is published. */
  publishIds: string[];
}

const SHOWN = 8;

/** Always shown before content goes live, because one entry can be used by many others. */
export function ConfirmDialog({ confirm, onCancel, onConfirm }: { confirm: Confirm; onCancel: () => void; onConfirm: () => void }) {
  const { space, settings } = useServices();
  const { publishIds } = confirm;
  const [usedBy, setUsedBy] = useState<UsedBy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null!);

  useEffect(() => {
    if (!publishIds.length) return;
    let closed = false;
    space.usedBy(publishIds, () => closed).then(
      (u) => !closed && setUsedBy(u),
      (e) => !closed && setError(messageOf(e)),
    );
    return () => {
      closed = true;
    };
  }, [space, publishIds]);

  const waiting = publishIds.length > 0 && !usedBy && !error;
  const users = usedBy?.users ?? [];
  return (
    <Modal isShown onClose={onCancel} size="medium" initialFocusRef={cancelRef}>
      {() => (
        <>
          <Modal.Header title={confirm.title} onClose={onCancel} />
          <Modal.Content>
            {confirm.lines.map((line) => (
              <Paragraph key={line}>{line}</Paragraph>
            ))}
            {waiting && (
              <Flex gap="spacingXs" alignItems="center" marginBottom="spacingM">
                <Spinner size="small" />
                <Text>Checking which other entries use these…</Text>
              </Flex>
            )}
            {error && (
              <Note variant="warning" className="sw-gap" title="Couldn’t check which other entries use these">
                {error} You can still publish, but other pages may change too.
              </Note>
            )}
            {usedBy && users.length === 0 && !usedBy.partial && <Paragraph>No other entries use them.</Paragraph>}
            {usedBy && users.length === 0 && usedBy.partial && (
              <Paragraph>None of the first {plural(usedBy.checked, 'entry', 'entries')} checked are used by others. The rest weren’t checked.</Paragraph>
            )}
            {usedBy && users.length > 0 && (
              <Note
                variant="warning"
                className="sw-gap"
                title={`${usedBy.partial ? 'At least ' : ''}${plural(users.length, 'other entry uses', 'other entries use')} them and may show the new words too`}
              >
                <List>
                  {(showAll ? users : users.slice(0, SHOWN)).map((u) => (
                    <List.Item key={u.id}>
                      {u.title} ({u.contentTypeName}
                      {u.live ? '' : ', draft'})
                    </List.Item>
                  ))}
                </List>
                {users.length > SHOWN && !showAll && (
                  <Button size="small" variant="transparent" onClick={() => setShowAll(true)}>
                    Show all {users.length}
                  </Button>
                )}
              </Note>
            )}
            <Text fontColor="gray600">You can undo this for {settings.undoDays} days.</Text>
          </Modal.Content>
          <Modal.Controls>
            <Button ref={cancelRef} onClick={onCancel}>Cancel</Button>
            <Button variant="primary" isDisabled={waiting} onClick={onConfirm}>{confirm.action}</Button>
          </Modal.Controls>
        </>
      )}
    </Modal>
  );
}
