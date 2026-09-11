import { buildChunks, hashTaskSource } from './task-chunker';

const task = {
  reference: 'APRAS-042',
  title: 'Add response caching',
  description: [
    '## Problem',
    '',
    'The board refetches every task on each drag.',
    '',
    '## Acceptance Criteria',
    '',
    '- [ ] Dragging does not refetch',
  ].join('\n'),
  technicalNotes: '## Approach\n\nUse Redis with a short TTL.',
  acceptanceCriteria: '- [ ] A second drag inside the TTL hits no endpoint.',
};

const comments = [
  { id: 'c1', content: 'Agreed, TTL of 60s.', createdAt: new Date(0) },
];

describe('buildChunks', () => {
  it('leads with an identity chunk carrying the reference and a summary', () => {
    const [first] = buildChunks(task, comments);
    expect(first.sourceType).toBe('title');
    expect(first.content).toContain('APRAS-042 — Add response caching');
    expect(first.content).toContain('The board refetches');
  });

  it('splits the description on its headings', () => {
    const description = buildChunks(task, []).filter(
      (c) => c.sourceType === 'description',
    );
    expect(description.map((c) => c.heading)).toEqual([
      'Problem',
      'Acceptance Criteria',
    ]);
    expect(description[1].content).toContain('- [ ] Dragging does not refetch');
    // The heading line itself is consumed as the boundary, not kept as content.
    expect(description[0].content).not.toContain('## Problem');
  });

  it('prefixes the embedded text with ticket identity but leaves content clean', () => {
    const [, problem] = buildChunks(task, []);
    expect(problem.embedText).toContain(
      'APRAS-042 — Add response caching › Problem',
    );
    expect(problem.embedText).toContain(problem.content);
    expect(problem.content).not.toContain('APRAS-042');
  });

  it('files technical notes under their own source type', () => {
    const notes = buildChunks(task, []).filter(
      (c) => c.sourceType === 'technical_notes',
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].content).toContain('Redis');
    expect(notes[0].embedText).toContain('Technical notes › Approach');
  });

  it('files acceptance criteria under their own source type', () => {
    const criteria = buildChunks(task, []).filter(
      (c) => c.sourceType === 'acceptance_criteria',
    );
    expect(criteria).toHaveLength(1);
    expect(criteria[0].content).toContain('hits no endpoint');
    expect(criteria[0].embedText).toContain('Acceptance criteria');
  });

  it('gives each comment its own chunk, tagged with the comment id', () => {
    const chunk = buildChunks(task, comments).find(
      (c) => c.sourceType === 'comment',
    );
    expect(chunk?.sourceId).toBe('c1');
    expect(chunk?.content).toBe('Agreed, TTL of 60s.');
  });

  it('keeps (sourceType, sourceId, chunkIndex) unique across a ticket', () => {
    const keys = buildChunks(task, comments).map(
      (c) => `${c.sourceType}:${c.sourceId}:${c.chunkIndex}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('drops empty sections instead of embedding whitespace', () => {
    const chunks = buildChunks(
      { ...task, description: '## Empty\n\n   \n', technicalNotes: null },
      [],
    );
    expect(chunks.filter((c) => c.sourceType === 'description')).toHaveLength(0);
  });

  it('splits an over-long section on paragraph boundaries', () => {
    const paragraph = `${'word '.repeat(120)}\n\n`;
    const chunks = buildChunks(
      { ...task, description: `## Long\n\n${paragraph.repeat(6)}`, technicalNotes: null },
      [],
    );
    const long = chunks.filter((c) => c.sourceType === 'description');
    expect(long.length).toBeGreaterThan(1);
    for (const chunk of long) {
      expect(chunk.content.length).toBeLessThanOrEqual(6000);
      expect(chunk.heading).toBe('Long');
    }
  });

  it('survives a ticket with no reference and no bodies', () => {
    const chunks = buildChunks(
      {
        reference: null,
        title: 'Bare',
        description: null,
        technicalNotes: null,
        acceptanceCriteria: null,
      },
      [],
    );
    expect(chunks).toHaveLength(1);
    expect(chunks[0].content).toBe('Bare');
  });
});

describe('hashTaskSource', () => {
  it('is stable for unchanged input', () => {
    expect(hashTaskSource(task, comments)).toBe(hashTaskSource(task, comments));
  });

  it('changes when a body changes — this is what marks a ticket stale', () => {
    expect(hashTaskSource({ ...task, title: 'Other' }, comments)).not.toBe(
      hashTaskSource(task, comments),
    );
  });

  it('changes when acceptance criteria are written', () => {
    expect(
      hashTaskSource(
        { ...task, acceptanceCriteria: 'Something else' },
        comments,
      ),
    ).not.toBe(hashTaskSource(task, comments));
  });

  // The field was added after tickets were already indexed, so an empty one has
  // to hash exactly as it did before it existed — otherwise shipping it marks
  // every ticket on every board stale at once.
  it('ignores acceptance criteria that were never written', () => {
    expect(
      hashTaskSource({ ...task, acceptanceCriteria: null }, comments),
    ).toBe(hashTaskSource({ ...task, acceptanceCriteria: '' }, comments));
  });

  it('changes when a comment is added', () => {
    expect(
      hashTaskSource(task, [
        ...comments,
        { id: 'c2', content: 'More', createdAt: new Date(1) },
      ]),
    ).not.toBe(hashTaskSource(task, comments));
  });
});
