import { defineCollection, field } from '@apex/query/schema'
import { labelDay } from '../../core/kit/actions.ts'

export const Services = defineCollection(
  'services',
  {
    name: field.text({ required: true, minLength: 2, maxLength: 60 }),
    category: field.enum('Haircut', 'Beard', 'Kids', 'Grooming'),
    price: field.number({ required: true, min: 0 }),
    duration_min: field.number({ min: 5 }),
    active: field.boolean(),
  },
  {
    id: 1,
    lookup: { field: 'name' },
    references: [
      {
        collection: 'tickets',
        field: 'service_id',
        match: 'id',
        restrictDelete: true,
        message: 'Service has tickets on record — deactivate it instead of deleting',
      },
    ],
    seed: [
      { id: 'svc_fade', name: 'Fade Cut', category: 'Haircut', price: 300, duration_min: 30, active: true },
      { id: 'svc_clean', name: 'Clean Shave', category: 'Haircut', price: 200, duration_min: 20, active: true },
      { id: 'svc_beard', name: 'Beard Trim & Line-up', category: 'Beard', price: 150, duration_min: 15, active: true },
      { id: 'svc_kids', name: 'Kids Cut', category: 'Kids', price: 200, duration_min: 20, active: true },
      { id: 'svc_dye', name: 'Black Dye & Wash', category: 'Grooming', price: 500, duration_min: 40, active: true },
    ],
  },
)

export const Barbers = defineCollection(
  'barbers',
  {
    name: field.text({ required: true, minLength: 2, maxLength: 60 }),
    phone: field.text({ maxLength: 30 }),
    commission_pct: field.number({ required: true, min: 0, max: 100 }),
    chair_no: field.number({ min: 1 }),
    status: field.enum('available', 'busy', 'off'),
  },
  {
    id: 2,
    lookup: { field: 'name' },
    references: [
      {
        collection: 'tickets',
        field: 'barber_id',
        match: 'id',
        restrictDelete: true,
        message: 'Barber has tickets on record — mark them off duty instead of deleting',
      },
    ],
    seed: [
      { id: 'brb_1', name: 'Brian Otieno', phone: '+254 712 200 001', commission_pct: 40, chair_no: 1, status: 'available' },
      { id: 'brb_2', name: 'Kevin Mwangi', phone: '+254 712 200 002', commission_pct: 40, chair_no: 2, status: 'available' },
      { id: 'brb_3', name: 'Hassan Ali', phone: '+254 712 200 003', commission_pct: 45, chair_no: 3, status: 'off' },
    ],
  },
)

export const Tickets = defineCollection(
  'tickets',
  {
    client_name: field.text({ required: true, maxLength: 60 }),
    client_phone: field.text({ maxLength: 30 }),
    service_id: field.ref(Services),
    service_name: field.text({ required: true }),
    barber_id: field.ref(Barbers),
    barber_name: field.text({ required: true }),
    price: field.number({ required: true, min: 0 }),
    /** The barber's rate when the ticket was written, so a later rate change cannot rewrite pay. */
    commission_pct: field.number({ min: 0, max: 100 }),
    commission_amount: field.number({ min: 0 }),
    payment_method: field.enum('M-Pesa', 'Cash', 'Card'),
    status: field.enum('waiting', 'in_chair', 'completed', 'cancelled'),
    service_date: field.text({ required: true }),
    // What the operator reads (`23 Dec 2026`); `service_date` stays `yyyy-MM-dd`.
    service_date_label: field.text(),
    created_at: field.text(),
  },
  {
    id: 3,
    seed: [
      {
        id: 'tkt_1',
        client_name: 'Walk-in Client',
        client_phone: '',
        service_id: 'svc_fade',
        service_name: 'Fade Cut',
        barber_id: 'brb_1',
        barber_name: 'Brian Otieno',
        price: 300,
        commission_pct: 40,
        commission_amount: 120,
        payment_method: 'M-Pesa',
        status: 'completed',
        service_date: '2026-12-23',
        service_date_label: labelDay('2026-12-23'),
        created_at: '09:15',
      },
      {
        id: 'tkt_2',
        client_name: 'Samuel Njoroge',
        client_phone: '+254 733 400 010',
        service_id: 'svc_beard',
        service_name: 'Beard Trim & Line-up',
        barber_id: 'brb_2',
        barber_name: 'Kevin Mwangi',
        price: 150,
        commission_pct: 40,
        commission_amount: 0,
        payment_method: 'Cash',
        status: 'waiting',
        service_date: '2026-12-23',
        service_date_label: labelDay('2026-12-23'),
        created_at: '10:05',
      },
      {
        id: 'tkt_3',
        client_name: 'Alex Kimani',
        client_phone: '',
        service_id: 'svc_clean',
        service_name: 'Clean Shave',
        barber_id: 'brb_1',
        barber_name: 'Brian Otieno',
        price: 200,
        commission_pct: 40,
        commission_amount: 0,
        payment_method: 'M-Pesa',
        status: 'in_chair',
        service_date: '2026-12-23',
        service_date_label: labelDay('2026-12-23'),
        created_at: '10:20',
      },
    ],
  },
)

export const Expenses = defineCollection(
  'expenses',
  {
    category: field.enum('Blades', 'Supplies', 'Utilities', 'Rent', 'Other'),
    amount: field.number({ required: true, min: 1 }),
    note: field.text({ maxLength: 120 }),
    expense_date: field.text({ required: true }),
    // What the operator reads (`23 Dec 2026`); `expense_date` stays `yyyy-MM-dd`.
    expense_date_label: field.text(),
    created_at: field.text(),
  },
  {
    id: 4,
    seed: [
      {
        id: 'exp_1',
        category: 'Blades',
        amount: 200,
        note: 'Pack of razor blades',
        expense_date: '2026-12-23',
        expense_date_label: labelDay('2026-12-23'),
        created_at: '08:00',
      },
    ],
  },
)

export const services = Services.toJSON()
export const barbers = Barbers.toJSON()
export const tickets = Tickets.toJSON()
export const expenses = Expenses.toJSON()
