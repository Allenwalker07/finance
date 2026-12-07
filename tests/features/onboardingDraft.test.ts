import { initialAccounts, withNewAccount } from '../../src/features/onboarding/accountsDraft';

describe('setup accounts draft', () => {
  it('starts with one bank account and Cash, so nobody has to delete an empty card', () => {
    expect(initialAccounts().map((a) => [a.type, a.name])).toEqual([
      ['bank', ''],
      ['cash', 'Cash'],
    ]);
  });

  it('adds new accounts before Cash, keeping Cash last', () => {
    const two = withNewAccount(initialAccounts(), 'b');
    const three = withNewAccount(two, 'c');
    expect(three.map((a) => a.key)).toEqual(['a1', 'b', 'c', 'cash']);
    expect(three[1]).toEqual({ key: 'b', name: '', type: 'bank', balanceText: '', asOf: 'today' });
  });

  it('appends when Cash was removed', () => {
    const noCash = initialAccounts().filter((a) => a.key !== 'cash');
    expect(withNewAccount(noCash, 'b').map((a) => a.key)).toEqual(['a1', 'b']);
  });
});
