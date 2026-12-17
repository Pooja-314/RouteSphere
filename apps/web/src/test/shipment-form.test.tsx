import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ShipmentFormView } from '@/app/(app)/shipments/new/shipment-form';
import { shipmentFormSchema } from '@/lib/schemas';

const customers = [{ id: 'c1', name: 'Meera Textiles' }];

describe('shipment form', () => {
  it('blocks submission and explains every invalid field', async () => {
    const onSubmit = vi.fn();
    render(<ShipmentFormView customers={customers} onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole('button', { name: 'Create shipment' }));
    expect(await screen.findByText(/Describe the contents/)).toBeInTheDocument();
    expect(screen.getAllByText('Address is required')).toHaveLength(2);
    expect(screen.getByText('Select a customer')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits a valid multi-stop shipment', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ShipmentFormView customers={customers} onSubmit={onSubmit} />);
    await userEvent.selectOptions(screen.getByLabelText('Customer'), 'c1');
    await userEvent.type(screen.getByLabelText('Contents'), 'Fabric rolls');
    await userEvent.type(screen.getByLabelText('Weight (kg)'), '120');
    await userEvent.type(screen.getByLabelText('Address', { selector: '#stops\\.0\\.address' }), 'Industrial Area');
    await userEvent.type(screen.getByLabelText('Address', { selector: '#stops\\.1\\.address' }), 'Sector 22 Market');
    await userEvent.click(screen.getByRole('button', { name: /Add stop/ }));
    const third = screen.getAllByRole('listitem')[2];
    await userEvent.type(within(third).getByLabelText('Address'), 'Sector 35');
    await userEvent.click(screen.getByRole('button', { name: 'Create shipment' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const v = onSubmit.mock.calls[0][0];
    expect(v.stops.map((s: { type: string }) => s.type)).toEqual(['PICKUP', 'DELIVERY', 'DELIVERY']);
    expect(v.weightKg).toBe(120);
  });

  it('schema rejects pickups after deliveries, missing delivery and past deadlines', () => {
    const base = { description: 'Box', weightKg: 5, priority: 'NORMAL', promisedBy: new Date(Date.now() + 3600_000).toISOString() };
    expect(shipmentFormSchema.safeParse({ ...base, stops: [{ type: 'DELIVERY', address: 'A street' }, { type: 'PICKUP', address: 'B street' }] }).success).toBe(false);
    expect(shipmentFormSchema.safeParse({ ...base, stops: [{ type: 'PICKUP', address: 'A street' }] }).success).toBe(false);
    expect(shipmentFormSchema.safeParse({ ...base, promisedBy: '2020-01-01T00:00', stops: [{ type: 'DELIVERY', address: 'A street' }] }).success).toBe(false);
    expect(shipmentFormSchema.safeParse({ ...base, stops: [{ type: 'DELIVERY', address: 'A street' }] }).success).toBe(true);
  });
});
