import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import TicketQuickTimeEntry from './TicketQuickTimeEntry';
import { BILLING_CHANGED_EVENT } from '../../lib/timerActions';

let canManageBilling = true;
const fetchWithAuth = vi.fn();
const showToast = vi.fn();
vi.mock('../../lib/permissions', () => ({ usePermissions: () => ({ can: () => canManageBilling }) }));
vi.mock('../../stores/auth', () => ({ fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args) }));
vi.mock('../shared/Toast', () => ({ showToast: (...args: unknown[]) => showToast(...args) }));
vi.mock('../shared/WorkTypeSelect', () => ({ default: ({ onChange, testId }: { onChange: (value: string | null) => void; testId: string }) => (
  <select data-testid={testId} onChange={(e) => onChange(e.target.value || null)}><option value="">None</option><option value="wt-1">Remote</option></select>
) }));

const defaults = { workTypeId: 'wt-1', hourlyRate: '150.00', currencyCode: 'EUR', isBillable: true };
const fill = () => {
  fireEvent.click(screen.getByTestId('ticket-billing-detailed-mode'));
  fireEvent.change(screen.getByTestId('ticket-billing-work-date'), { target: { value: '2025-06-12' } });
  fireEvent.change(screen.getByTestId('ticket-billing-start-time'), { target: { value: '09:00' } });
  fireEvent.change(screen.getByTestId('ticket-billing-end-time'), { target: { value: '10:00' } });
};
const post = () => fetchWithAuth.mock.calls.find(([url]) => url === '/time-entries');

beforeEach(() => {
  canManageBilling = true;
  fetchWithAuth.mockReset();
  showToast.mockReset();
  fetchWithAuth.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: {} }) });
});

describe('TicketQuickTimeEntry detailed mode', () => {
  it('leaves the composer quick-only unless explicitly enabled', () => {
    render(<TicketQuickTimeEntry ticketId="tk-1" defaults={defaults} onLogged={vi.fn()} />);
    expect(screen.queryByTestId('ticket-billing-detailed-mode')).toBeNull();
    expect(screen.getByTestId('ticket-billing-quick-add-minutes')).toBeInTheDocument();
  });

  it('continues to post the quick minutes interval for the composer', async () => {
    render(<TicketQuickTimeEntry ticketId="tk-1" defaults={defaults} testIdPrefix="ticket-log-time" onLogged={vi.fn()} />);
    fireEvent.change(screen.getByTestId('ticket-log-time-minutes'), { target: { value: '30' } });
    fireEvent.click(screen.getByTestId('ticket-log-time-submit'));
    await waitFor(() => expect(post()).toBeTruthy());
    const body = JSON.parse((post()![1] as RequestInit).body as string);
    expect(new Date(body.endedAt).getTime() - new Date(body.startedAt).getTime()).toBe(30 * 60_000);
  });

  it('sends the historical local interval and preserves defaults and refresh signalling', async () => {
    const logged = vi.fn();
    const billing = vi.fn();
    window.addEventListener(BILLING_CHANGED_EVENT, billing);
    try {
      render(<TicketQuickTimeEntry ticketId="tk-1" defaults={defaults} allowDetailed onLogged={logged} />);
      fill();
      const description = '- Outlook eingerichtet\n- Drucker verbunden\n\n- Datensicherung geprüft';
      const input = screen.getByTestId('ticket-billing-quick-add-description');
      expect(input.tagName).toBe('TEXTAREA');
      fireEvent.change(input, { target: { value: description } });
      expect(screen.getByTestId('ticket-billing-duration')).toHaveTextContent('1h');
      fireEvent.click(screen.getByTestId('ticket-billing-quick-add-submit'));
      await waitFor(() => expect(post()).toBeTruthy());
      const body = JSON.parse((post()![1] as RequestInit).body as string);
      expect(body).toMatchObject({ ticketId: 'tk-1', description });
      expect(body).not.toHaveProperty('workTypeId');
      expect(body).not.toHaveProperty('isBillable');
      expect(body).not.toHaveProperty('hourlyRate');
      expect(new Date(body.startedAt)).toEqual(new Date(2025, 5, 12, 9));
      expect(new Date(body.endedAt)).toEqual(new Date(2025, 5, 12, 10));
      await waitFor(() => expect(logged).toHaveBeenCalledOnce());
      await waitFor(() => expect(billing).toHaveBeenCalled());
    } finally { window.removeEventListener(BILLING_CHANGED_EVENT, billing); }
  });

  it('rejects reversed intervals and accepts explicit next-day end', async () => {
    render(<TicketQuickTimeEntry ticketId="tk-1" defaults={defaults} allowDetailed onLogged={vi.fn()} />);
    fill();
    fireEvent.change(screen.getByTestId('ticket-billing-start-time'), { target: { value: '23:00' } });
    fireEvent.change(screen.getByTestId('ticket-billing-end-time'), { target: { value: '01:00' } });
    fireEvent.click(screen.getByTestId('ticket-billing-quick-add-submit'));
    expect(screen.getByTestId('ticket-billing-detailed-error')).toHaveTextContent(/after/i);
    expect(post()).toBeUndefined();
    fireEvent.click(screen.getByTestId('ticket-billing-next-day'));
    expect(screen.getByTestId('ticket-billing-duration')).toHaveTextContent('2h');
    fireEvent.click(screen.getByTestId('ticket-billing-quick-add-submit'));
    await waitFor(() => expect(post()).toBeTruthy());
  });

  it('retains fields on API refusal', async () => {
    fetchWithAuth.mockResolvedValue({ ok: false, status: 403, json: async () => ({ error: 'Forbidden' }) });
    render(<TicketQuickTimeEntry ticketId="tk-1" defaults={defaults} allowDetailed onLogged={vi.fn()} />);
    fill();
    fireEvent.click(screen.getByTestId('ticket-billing-quick-add-submit'));
    await waitFor(() => expect(showToast).toHaveBeenCalled());
    expect(screen.getByTestId('ticket-billing-work-date')).toHaveValue('2025-06-12');
    expect(screen.getByTestId('ticket-billing-start-time')).toHaveValue('09:00');
    expect(screen.getByTestId('ticket-billing-end-time')).toHaveValue('10:00');
  });

  it('honours the existing billing permissions in detailed mode', async () => {
    canManageBilling = false;
    render(<TicketQuickTimeEntry ticketId="tk-1" defaults={defaults} allowDetailed onLogged={vi.fn()} />);
    fill();
    expect(screen.getByTestId('ticket-billing-quick-add-billable')).toBeDisabled();
    expect(screen.getByTestId('ticket-billing-quick-add-rate')).toHaveAttribute('readonly');
    fireEvent.click(screen.getByTestId('ticket-billing-quick-add-submit'));
    await waitFor(() => expect(post()).toBeTruthy());
    const body = JSON.parse((post()![1] as RequestInit).body as string);
    expect(body).not.toHaveProperty('isBillable');
    expect(body).not.toHaveProperty('hourlyRate');
  });

  it('passes explicit work type, billability and rate overrides through the existing path', async () => {
    render(<TicketQuickTimeEntry ticketId="tk-1" defaults={defaults} allowDetailed onLogged={vi.fn()} />);
    fill();
    fireEvent.change(screen.getByTestId('ticket-billing-quick-add-work-type'), { target: { value: 'wt-1' } });
    fireEvent.change(screen.getByTestId('ticket-billing-quick-add-work-type'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('ticket-billing-quick-add-billable'));
    fireEvent.change(screen.getByTestId('ticket-billing-quick-add-rate'), { target: { value: '85.50' } });
    fireEvent.click(screen.getByTestId('ticket-billing-quick-add-submit'));
    await waitFor(() => expect(post()).toBeTruthy());
    const body = JSON.parse((post()![1] as RequestInit).body as string);
    expect(body).toMatchObject({ workTypeId: null, isBillable: false, hourlyRate: 85.5 });
  });
});
