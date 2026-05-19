import t from 'tap';
import {
  createRoundRandom,
  deterministicUuid,
  expectedValue,
  parseCliArgs,
  parseWeightedDistribution,
  pickWeightedValue,
  summarizeDistribution,
} from './tooling.utils';

t.test('tooling.utils', (t) => {
  t.test('parseCliArgs supports key-value and equals formats', (t) => {
    const args = parseCliArgs([
      'positional',
      '--users=1000',
      '--currency',
      'USD',
      '--flag',
    ]);

    t.equal(args.users, '1000');
    t.equal(args.currency, 'USD');
    t.equal(args.flag, 'true');
    t.same(args._, ['positional']);
    t.end();
  });

  t.test(
    'weighted distribution parses and keeps expected value near target',
    (t) => {
      const dist = parseWeightedDistribution(
        '0:0.2,0.5:0.2,1:0.25,1.5:0.2,2:0.15',
      );
      const expectation = expectedValue(dist);

      t.equal(
        Number(expectation.toFixed(4)),
        0.95,
        'expected value should be 0.95',
      );
      t.equal(pickWeightedValue(dist, 0), 0);
      t.equal(pickWeightedValue(dist, 1), 2);
      t.end();
    },
  );

  t.test('deterministic random and uuid are reproducible', (t) => {
    const randomA = createRoundRandom(42, 17);
    const randomB = createRoundRandom(42, 17);
    const seriesA = [randomA(), randomA(), randomA()];
    const seriesB = [randomB(), randomB(), randomB()];

    t.same(seriesA, seriesB);

    const uuidA = deterministicUuid(42, 17, 'bet');
    const uuidB = deterministicUuid(42, 17, 'bet');
    t.equal(uuidA, uuidB);
    t.match(
      uuidA,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    t.end();
  });

  t.test('summarizeDistribution computes percentiles and stddev', (t) => {
    const summary = summarizeDistribution([1, 2, 3, 4, 5]);

    t.equal(summary.count, 5);
    t.equal(summary.min, 1);
    t.equal(summary.max, 5);
    t.equal(summary.mean, 3);
    t.ok(summary.stddev > 0);
    t.equal(summary.p50, 3);
    t.end();
  });

  t.end();
});
