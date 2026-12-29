import {
  DivGallery,
  DivSolidBackground,
  DivText,
  NumberVariable,
  StringVariable,
  divCard,
  expression,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'
import { dateInput } from '../../../core/kit/custom.ts'
import { pickDay } from '../../../core/kit/actions.ts'
import {
  container,
  filterPill,
  formInput,
  headerBar,
  kpiCard,
  listBlock,
  palette,
  refreshAllActionSet,
  refreshSettledActionSet,
  sectionLabel,
  setVar,
  statusBadge,
  todayAction,
} from './shared.ts'
import { scrollPanel } from '../../../core/kit/div.ts'

const variables = [
  new StringVariable({ name: 'kinyozi.status', value: 'Chair queue ready' }),
  new StringVariable({ name: 'kinyozi.today', value: '' }),
  new NumberVariable({ name: 'kinyozi.waiting_count', value: 0 }),
  new NumberVariable({ name: 'kinyozi.in_chair_count', value: 0 }),
  new NumberVariable({ name: 'kinyozi.completed_count', value: 0 }),
  new NumberVariable({ name: 'kinyozi.completed_total', value: 0 }),
  new NumberVariable({ name: 'kinyozi.today_total', value: 0 }),
  new NumberVariable({ name: 'kinyozi.today_count', value: 0 }),
  new NumberVariable({ name: 'kinyozi.available_barbers', value: 0 }),
  new StringVariable({ name: 'kinyozi.queue_json', value: '[]' }),
  new NumberVariable({ name: 'kinyozi.queue_count', value: 0 }),
  new StringVariable({ name: 'kinyozi.services_json', value: '[]' }),
  new NumberVariable({ name: 'kinyozi.services_count', value: 0 }),
  new StringVariable({ name: 'kinyozi.bookable_services_json', value: '[]' }),
  new StringVariable({ name: 'kinyozi.barbers_json', value: '[]' }),
  new NumberVariable({ name: 'kinyozi.barbers_count', value: 0 }),
  new StringVariable({ name: 'kinyozi.on_duty_barbers_json', value: '[]' }),
  new StringVariable({ name: 'kinyozi.show_walkin', value: 'closed' }),
  new StringVariable({ name: 'kinyozi.form_client_name', value: '' }),
  new StringVariable({ name: 'kinyozi.form_client_phone', value: '' }),
  new StringVariable({ name: 'kinyozi.form_service_id', value: '' }),
  new StringVariable({ name: 'kinyozi.form_service_name', value: 'Tap a service below' }),
  new StringVariable({ name: 'kinyozi.form_service_price', value: '0' }),
  new StringVariable({ name: 'kinyozi.form_barber_id', value: '' }),
  new StringVariable({ name: 'kinyozi.form_barber_name', value: 'Tap a barber below' }),
  new StringVariable({ name: 'kinyozi.form_barber_pct', value: '40' }),
  new StringVariable({ name: 'kinyozi.form_payment', value: 'M-Pesa' }),
  new StringVariable({ name: 'kinyozi.form_service_date', value: '' }),
  new StringVariable({ name: 'kinyozi.form_service_date_label', value: '' }),
  new StringVariable({ name: 'kinyozi.queue_errors', value: '' }),
  new StringVariable({ name: 'user.engine_error', value: '' }),
]

/** One button of the per-row action bar. */
const rowButton = (label: string, fg: string, bg: string, actions: any[], marginRight = 6) =>
  container({
    width: { type: 'wrap_content' },
    height: { type: 'fixed', value: 32 },
    margins: { right: marginRight },
    paddings: { left: 12, right: 12 },
    background: [new DivSolidBackground({ color: bg })],
    border: { corner_radius: 8 },
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions,
    items: [new DivText({ text: label, font_size: 11, font_weight: 'bold', text_color: fg, max_lines: 1 })],
  })

const settle = (logId: string, method: string) => [
  {
    log_id: logId,
    url: 'local-db://op/db.update',
    payload: {
      collection: 'tickets',
      id: '@{item.id}',
      data: {
        status: 'completed',
        payment_method: method,
        commission_amount: '@{item.price * item.commission_pct / 100}',
      },
      output: { errors_json: 'kinyozi.queue_errors' },
    },
  },
  setVar(`${logId}_msg`, 'kinyozi.status', expression(`@{'Settled ' + item.client_name + ' · ${method}'}`)),
  ...refreshSettledActionSet(`settled_${logId}`),
]

const queueRow = container({
  orientation: 'vertical',
  width: matchParent(),
  background: [new DivSolidBackground({ color: palette.card })],
  border: { corner_radius: 14, stroke: { color: palette.border, width: 1 } },
  paddings: { top: 12, bottom: 12, left: 12, right: 12 },
  items: [
    container({
      orientation: 'horizontal',
      width: matchParent(),
      content_alignment_vertical: 'center',
      items: [
        container({
          orientation: 'vertical',
          width: weighted(1),
          margins: { right: 8 },
          items: [
            new DivText({
              text: expression('@{item.client_name}'),
              font_size: 14,
              font_weight: 'bold',
              text_color: palette.text,
              max_lines: 1,
            }),
            new DivText({
              text: expression("@{item.service_name + ' • ' + item.barber_name + ' • KES ' + toString(item.price)}"),
              font_size: 11,
              text_color: palette.muted,
              margins: { top: 2 },
              max_lines: 1,
            }),
          ],
        }),
        statusBadge(
          expression("@{item.status == 'in_chair' ? 'IN CHAIR' : 'WAITING'}"),
          expression(`@{item.status == 'in_chair' ? '${palette.amberSoft}' : '${palette.blueSoft}'}`),
          expression(`@{item.status == 'in_chair' ? '${palette.amber}' : '${palette.blue}'}`),
        ),
      ],
    }),
    container({
      orientation: 'horizontal',
      width: matchParent(),
      margins: { top: 10 },
      items: [
        container({
          width: { type: 'wrap_content' },
          height: { type: 'fixed', value: 32 },
          margins: { right: 6 },
          paddings: { left: 12, right: 12 },
          background: [new DivSolidBackground({ color: palette.ink })],
          border: { corner_radius: 8 },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          visibility: expression("@{item.status == 'waiting' ? 'visible' : 'gone'}"),
          actions: [
            {
              log_id: 'queue_start_cut',
              url: 'local-db://op/db.update',
              payload: {
                collection: 'tickets',
                id: '@{item.id}',
                data: { status: 'in_chair' },
                output: { errors_json: 'kinyozi.queue_errors' },
              },
            },
            setVar('queue_start_msg', 'kinyozi.status', expression("@{'Start cut · ' + item.client_name}")),
            ...refreshSettledActionSet('queue_started'),
          ],
          items: [new DivText({ text: 'Start Cut', font_size: 11, font_weight: 'bold', text_color: '#FFFFFF', max_lines: 1 })],
        }),
        container({
          orientation: 'horizontal',
          width: { type: 'wrap_content' },
          visibility: expression("@{item.status == 'in_chair' ? 'visible' : 'gone'}"),
          items: [
            rowButton('M-Pesa', '#FFFFFF', palette.green, settle('settle_mpesa', 'M-Pesa')),
            rowButton('Cash', '#FFFFFF', palette.blue, settle('settle_cash', 'Cash')),
            rowButton('Card', '#FFFFFF', palette.amber, settle('settle_card', 'Card')),
          ],
        }),
        container({
          width: { type: 'wrap_content' },
          height: { type: 'fixed', value: 32 },
          paddings: { left: 10, right: 10 },
          background: [new DivSolidBackground({ color: palette.redSoft })],
          border: { corner_radius: 8 },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          actions: [
            {
              log_id: 'queue_cancel',
              url: 'local-db://op/db.update',
              payload: {
                collection: 'tickets',
                id: '@{item.id}',
                data: { status: 'cancelled' },
                output: { errors_json: 'kinyozi.queue_errors' },
              },
            },
            setVar('queue_cancel_msg', 'kinyozi.status', expression("@{'Cancelled ' + item.client_name}")),
            ...refreshSettledActionSet('queue_cancelled'),
          ],
          items: [new DivText({ text: 'Cancel', font_size: 11, font_weight: 'bold', text_color: palette.red, max_lines: 1 })],
        }),
      ],
    }),
  ],
})

const servicePickRow = container({
  orientation: 'horizontal',
  width: matchParent(),
  background: [new DivSolidBackground({ color: palette.page })],
  border: { corner_radius: 10, stroke: { color: palette.border, width: 1 } },
  paddings: { top: 8, bottom: 8, left: 10, right: 10 },
  content_alignment_vertical: 'center',
  actions: [
    setVar('pick_svc_id', 'kinyozi.form_service_id', expression('@{item.id}')),
    setVar('pick_svc_name', 'kinyozi.form_service_name', expression('@{item.name}')),
    setVar('pick_svc_price', 'kinyozi.form_service_price', expression('@{toString(toInteger(item.price))}')),
  ],
  items: [
    container({
      orientation: 'vertical',
      width: weighted(1),
      margins: { right: 8 },
      items: [
        new DivText({ text: expression('@{item.name}'), font_size: 12, font_weight: 'bold', text_color: palette.text, max_lines: 1 }),
        new DivText({
          text: expression("@{item.category + ' • ' + toString(toInteger(item.duration_min)) + ' min'}"),
          font_size: 10,
          text_color: palette.muted,
          margins: { top: 1 },
          max_lines: 1,
        }),
      ],
    }),
    new DivText({
      text: expression("@{'KES ' + toString(item.price)}"),
      font_size: 12,
      font_weight: 'bold',
      text_color: palette.amber,
      width: { type: 'wrap_content' },
    }),
  ],
})

const barberPickRow = container({
  orientation: 'horizontal',
  width: matchParent(),
  background: [new DivSolidBackground({ color: palette.page })],
  border: { corner_radius: 10, stroke: { color: palette.border, width: 1 } },
  paddings: { top: 8, bottom: 8, left: 10, right: 10 },
  content_alignment_vertical: 'center',
  actions: [
    setVar('pick_brb_id', 'kinyozi.form_barber_id', expression('@{item.id}')),
    setVar('pick_brb_name', 'kinyozi.form_barber_name', expression('@{item.name}')),
    setVar('pick_brb_pct', 'kinyozi.form_barber_pct', expression('@{toString(toInteger(item.commission_pct))}')),
  ],
  items: [
    new DivText({
      text: expression("@{'Chair ' + toString(toInteger(item.chair_no))}"),
      font_size: 11,
      font_weight: 'bold',
      text_color: palette.ink,
      width: { type: 'fixed', value: 58 },
      max_lines: 1,
    }),
    new DivText({
      text: expression('@{item.name}'),
      font_size: 12,
      font_weight: 'bold',
      text_color: palette.text,
      width: weighted(1),
      max_lines: 1,
    }),
    new DivText({
      text: expression("@{toString(toInteger(item.commission_pct)) + '%'}" ),
      font_size: 11,
      font_weight: 'bold',
      text_color: palette.muted,
      width: { type: 'wrap_content' },
    }),
  ],
})

const walkinModal = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 16, right: 16, top: 18, bottom: 18 },
  visibility: expression("@{kinyozi.show_walkin == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'walkin_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: palette.card })],
      border: { corner_radius: 18 },
      paddings: { top: 16, bottom: 16, left: 14, right: 14 },
      actions: [{ log_id: 'walkin_panel_noop', url: 'app://noop' }],
      items: [
        new DivText({ text: 'New Walk-in', font_size: 17, font_weight: 'bold', text_color: palette.text }),
        new DivText({
          text: expression("@{kinyozi.form_service_name + ' · ' + kinyozi.form_barber_name}"),
          font_size: 11,
          font_weight: 'bold',
          text_color: palette.amber,
          margins: { top: 2, bottom: 10 },
          max_lines: 1,
        }),
        sectionLabel('CLIENT NAME', { bottom: 4 }),
        formInput('in_walkin_name', 'kinyozi.form_client_name', 'e.g. Peter Kamau'),
        sectionLabel('PHONE (OPTIONAL)', { top: 10, bottom: 4 }),
        formInput('in_walkin_phone', 'kinyozi.form_client_phone', '+254 7...', 'phone'),
        sectionLabel('SERVICE', { top: 12, bottom: 4 }),
        listBlock('kinyozi.bookable_services_json', servicePickRow, 6, 'No active services — switch one on in Services'),
        sectionLabel('BARBER', { top: 12, bottom: 4 }),
        listBlock('kinyozi.on_duty_barbers_json', barberPickRow, 6, 'Every barber is off duty — mark one free in Barbers'),
        sectionLabel('PAYMENT METHOD', { top: 12, bottom: 4 }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            filterPill('walk_pay', 'kinyozi.form_payment', 'M-Pesa', 'M-Pesa'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('walk_pay', 'kinyozi.form_payment', 'Cash', 'Cash'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('walk_pay', 'kinyozi.form_payment', 'Card', 'Card'),
          ],
        }),
        sectionLabel('SERVICE DATE', { top: 12, bottom: 4 }),
        dateInput({
          variable: 'kinyozi.form_service_date',
          id: 'in_walkin_date',
          placeholder: 'Pick the day of the cut',
          on_change: pickDay('kinyozi.form_service_date', 'kinyozi.form_service_date_label'),
          width: matchParent(),
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 6 },
          content_alignment_vertical: 'center',
          items: [
            new DivText({
              text: expression("@{kinyozi.form_service_date_label != '' ? kinyozi.form_service_date_label : 'No day picked yet'}"),
              font_size: 12,
              text_color: '#475569',
              width: weighted(1),
            }),
            container({
              width: { type: 'wrap_content' },
              height: { type: 'fixed', value: 30 },
              paddings: { left: 12, right: 12 },
              background: [new DivSolidBackground({ color: palette.blueSoft })],
              border: { corner_radius: 8, stroke: { color: '#BFDBFE', width: 1 } },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [todayAction('walkin_today')],
              items: [new DivText({ text: 'Today', font_size: 11, font_weight: 'bold', text_color: palette.blue })],
            }),
          ],
        }),
        new DivText({
          text: expression('@{kinyozi.queue_errors}'),
          font_size: 11,
          text_color: palette.red,
          margins: { top: 8 },
          visibility: expression("@{kinyozi.queue_errors != '' && kinyozi.queue_errors != '{}' ? 'visible' : 'gone'}"),
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 14 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_walkin', 'kinyozi.show_walkin', 'closed')],
              items: [
                new DivText({
                  text: 'Cancel',
                  font_size: 13,
                  font_weight: 'bold',
                  text_color: '#475569',
                  width: matchParent(),
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: palette.ink })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'walkin_save',
                  url: 'local-db://op/db.upsert',
                  payload: {
                    collection: 'tickets',
                    id: '',
                    data: {
                      client_name: '@{kinyozi.form_client_name}',
                      client_phone: '@{kinyozi.form_client_phone}',
                      service_id: '@{kinyozi.form_service_id}',
                      service_name: '@{kinyozi.form_service_name}',
                      barber_id: '@{kinyozi.form_barber_id}',
                      barber_name: '@{kinyozi.form_barber_name}',
                      price: '@{toInteger(kinyozi.form_service_price)}',
                      commission_pct: '@{toInteger(kinyozi.form_barber_pct)}',
                      commission_amount: 0,
                      payment_method: '@{kinyozi.form_payment}',
                      status: 'waiting',
                      service_date: "@{kinyozi.form_service_date != '' ? kinyozi.form_service_date : kinyozi.today}",
                      service_date_label: "@{kinyozi.form_service_date_label != '' ? kinyozi.form_service_date_label : format_date(now(), 'dd MMM yyyy')}",
                      created_at: "@{format_date(now(), 'dd MMM yyyy HH:mm')}",
                    },
                    output: { errors_json: 'kinyozi.queue_errors' },
                  },
                },
                setVar('walkin_saved_msg', 'kinyozi.status', expression("@{'Added ' + kinyozi.form_client_name + ' to the queue'}")),
                ...refreshAllActionSet('walkin_saved'),
                setVar(
                  'walkin_close',
                  'kinyozi.show_walkin',
                  expression("@{kinyozi.form_client_name != '' && kinyozi.form_service_id != '' ? 'closed' : 'open'}"),
                ),
              ],
              items: [
                new DivText({
                  text: 'Add to Queue',
                  font_size: 13,
                  font_weight: 'bold',
                  text_color: '#FFFFFF',
                  width: matchParent(),
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  ],
})

export const queueCard = divCard({}, {
  log_id: 'kinyozi_queue_card',
  variables,
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'overlap',
        width: matchParent(),
        height: matchParent(),
        items: [
          container({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: palette.page })],
            items: [
              headerBar(
                'Chair Queue',
                expression("@{toString(toInteger(kinyozi.available_barbers)) + ' barbers free · ' + kinyozi.status}"),
                container({
                  width: { type: 'wrap_content' },
                  background: [new DivSolidBackground({ color: palette.amber })],
                  border: { corner_radius: 10 },
                  paddings: { left: 12, right: 12, top: 8, bottom: 8 },
                  actions: [todayAction('walkin_open_today'), setVar('walkin_open', 'kinyozi.show_walkin', 'open')],
                  items: [new DivText({ text: '+ Walk-in', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF' })],
                }),
              ),
              new DivGallery({
                orientation: 'vertical',
                width: matchParent(),
                height: weighted(1),
                paddings: { top: 12, bottom: 14, left: 12, right: 12 },
                items: [
                  container({
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { bottom: 12 },
                    items: [
                      kpiCard('WAITING', expression('@{toInteger(kinyozi.waiting_count)}'), palette.blue, palette.blue, '#BFDBFE'),
                      container({ width: { type: 'fixed', value: 10 } }),
                      kpiCard(
                        'IN CHAIR',
                        expression('@{toInteger(kinyozi.in_chair_count)}'),
                        palette.amber,
                        palette.amber,
                        palette.amberSoft,
                      ),
                    ],
                  }),
                  container({
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { bottom: 14 },
                    items: [
                      kpiCard(
                        "TODAY'S SALES",
                        expression("@{'KES ' + toString(toInteger(kinyozi.today_total))}"),
                        palette.green,
                        palette.green,
                        palette.greenSoft,
                      ),
                      container({ width: { type: 'fixed', value: 10 } }),
                      kpiCard(
                        'CUTS TODAY',
                        expression('@{toInteger(kinyozi.today_count)}'),
                        palette.muted,
                        palette.text,
                      ),
                    ],
                  }),
                  new DivText({
                    text: expression('IN THE SHOP (@{toInteger(kinyozi.queue_count)})'),
                    font_size: 11,
                    font_weight: 'bold',
                    text_color: palette.muted,
                    margins: { bottom: 8 },
                  }),
                  listBlock('kinyozi.queue_json', queueRow, 10, 'Nobody is waiting — add a walk-in to start'),
                  container({
                    width: matchParent(),
                    height: { type: 'fixed', value: 40 },
                    margins: { top: 14 },
                    background: [new DivSolidBackground({ color: palette.card })],
                    border: { corner_radius: 10, stroke: { color: palette.border, width: 1 } },
                    content_alignment_horizontal: 'center',
                    content_alignment_vertical: 'center',
                    actions: [
                      setVar('queue_refresh_msg', 'kinyozi.status', 'Queue and totals refreshed'),
                      ...refreshAllActionSet('queue_refresh'),
                    ],
                    items: [
                      new DivText({
                        text: 'Refresh Queue',
                        font_size: 12,
                        font_weight: 'bold',
                        text_color: palette.ink,
                        text_alignment_horizontal: 'center',
                        max_lines: 1,
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
          walkinModal,
        ],
      }),
    },
  ],
})
