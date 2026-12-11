import { describe, expect, it } from 'vitest';

import { describeChange, recipients, REOPEN_NOTE } from '../src/lib/notify';

describe('describeChange', () => {
  const base = {
    title: 'Pothole',
    status: 'received' as const,
    statusNote: null,
    mergedInto: null,
  };

  it('announces a merge', () => {
    expect(describeChange(base, { ...base, mergedInto: 'AY-1' })?.title).toBe(
      'Pothole: combined with AY-1',
    );
  });
  it('asks to confirm a fix', () => {
    expect(describeChange(base, { ...base, status: 'resolved' })).toEqual({
      title: 'Pothole: Resolved',
      body: 'The LGU marked it fixed. Is it? Open the report to confirm.',
    });
  });
  it('does not announce a resident reopening as an LGU note', () => {
    expect(
      describeChange(base, { ...base, status: 'in_progress', statusNote: REOPEN_NOTE })?.body,
    ).toBe('Status changed to In progress.');
    expect(describeChange(base, { ...base, statusNote: REOPEN_NOTE })).toBeNull();
  });
  it('announces a new LGU note', () => {
    expect(describeChange(base, { ...base, statusNote: 'Crew on Monday' })).toEqual({
      title: 'Pothole: update from the LGU',
      body: 'Crew on Monday',
    });
  });
  it('ignores unrelated changes', () => {
    expect(describeChange(base, { ...base })).toBeNull();
  });
});

describe('recipients', () => {
  it('everyone once, minus the actor', () => {
    expect(recipients('a', ['a', 'b', 'c', 'b'], 'c')).toEqual(['a', 'b']);
  });
});
