import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { EventDetailPage } from './EventDetailPage';

jest.mock('../store/eventStore', () => ({
  useEventStore: (selector: (state: unknown) => unknown) =>
    selector({
      events: [
        {
          eventId: 'evt-payload',
          contractAddress: 'CCPAYLOADPAYLOADPAYLOADPAYLOADPAYLOAD',
          eventName: 'TaskCreated',
          type: 'contract',
          ledger: 123,
          topic: [],
          value: '{"detail":{"message":"hello"},"count":2}',
          txHash: 'tx-payload',
          receivedAt: Date.parse('2026-02-03T04:05:06.000Z'),
        },
      ],
      lastFetchedAt: 1,
      setTxHashFilter: jest.fn(),
    }),
}));

describe('EventDetailPage payload explorer', () => {
  it('uses the interactive payload viewer for structured event data', () => {
    const { container } = render(<EventDetailPage eventId="evt-payload" />);

    expect(container.querySelector('.payload-viewer__tree')).toBeTruthy();
    expect(screen.queryByText('"hello"')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^detail\s*:/i }));
    expect(screen.getByText('"hello"')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /raw view/i }));
    expect(container.querySelector('.payload-viewer__raw')).toHaveTextContent('"detail"');
    expect(container.querySelector('.payload-viewer__raw')).toHaveTextContent('"hello"');
  });
});
