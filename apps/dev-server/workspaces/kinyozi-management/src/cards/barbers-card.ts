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
import {
  container,
  filterPill,
  formInput,
  headerBar,
  listBlock,
  palette,
  refreshAllActionSet,
  sectionLabel,
  setVar,
  statusBadge,
} from './shared.ts'
import { scrollPanel } from '../../../core/kit/div.ts'

const variables = [
  new StringVariable({ name: 'kinyozi.status', value: 'Chair queue ready' }),
  new StringVariable({ name: 'kinyozi.barbers_json', value: '[]' }),
  new NumberVariable({ name: 'kinyozi.barbers_count', value: 0 }),
  new NumberVariable({ name: 'kinyozi.available_barbers', value: 0 }),
  new StringVariable({ name: 'kinyozi.show_barber_modal', value: 'closed' }),
  new StringVariable({ name: 'kinyozi.edit_barber_id', value: '' }),
  new StringVariable({ name: 'kinyozi.form_brb_name', value: '' }),
  new StringVariable({ name: 'kinyozi.form_brb_phone', value: '' }),
  new StringVariable({ name: 'kinyozi.form_brb_pct', value: '40' }),
  new StringVariable({ name: 'kinyozi.form_brb_chair', value: '1' }),
  new StringVariable({ name: 'kinyozi.form_brb_status', value: 'available' }),
  new StringVariable({ name: 'kinyozi.brb_errors', value: '' }),
  new StringVariable({ name: 'user.engine_error', value: '' }),
]

const statusAction = (logId: string, status: string) => [
  {
    log_id: logId,
    url: 'local-db://op/db.update',
    payload: {
      collection: 'barbers',
      id: '@{item.id}',
      data: { status },
      output: { errors_json: 'kinyozi.brb_errors' },
    },
  },
  setVar(`${logId}_msg`, 'kinyozi.status', expression(`@{item.name + ' → ${status}'}`)),
  ...refreshAllActionSet(`brb_${logId}`),
]

const statusButton = (label: string, fg: string, bg: string, actions: any[], marginRight = 6) =>
  container({
    width: { type: 'wrap_content' },
    height: { type: 'fixed', value: 30 },
    margins: { right: marginRight },
    paddings: { left: 10, right: 10 },
    background: [new DivSolidBackground({ color: bg })],
    border: { corner_radius: 8 },
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions,
    items: [new DivText({ text: label, font_size: 10, font_weight: 'bold', text_color: fg, max_lines: 1 })],
  })

const barberRow = container({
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
          width: { type: 'fixed', value: 38 },
          height: { type: 'fixed', value: 38 },
          background: [new DivSolidBackground({ color: palette.amberSoft })],
          border: { corner_radius: 19 },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          margins: { right: 10 },
          items: [
            new DivText({
              text: expression('@{toString(toInteger(item.chair_no))}'),
              font_size: 14,
              font_weight: 'bold',
              text_color: palette.amber,
              text_alignment_horizontal: 'center',
            }),
          ],
        }),
        container({
          orientation: 'vertical',
          width: weighted(1),
          margins: { right: 8 },
          items: [
            new DivText({
              text: expression('@{item.name}'),
              font_size: 14,
              font_weight: 'bold',
              text_color: palette.text,
              max_lines: 1,
            }),
            new DivText({
              text: expression("@{toString(toInteger(item.commission_pct)) + '% commission • ' + item.phone}" ),
              font_size: 11,
              text_color: palette.muted,
              margins: { top: 2 },
              max_lines: 1,
            }),
          ],
        }),
        statusBadge(
          expression(
            "@{item.status == 'available' ? 'FREE' : (item.status == 'busy' ? 'BUSY' : 'OFF DUTY')}",
          ),
          expression(
            `@{item.status == 'available' ? '${palette.greenSoft}' : (item.status == 'busy' ? '${palette.amberSoft}' : '#F1F5F9')}`,
          ),
          expression(
            `@{item.status == 'available' ? '${palette.green}' : (item.status == 'busy' ? '${palette.amber}' : '${palette.muted}')}`,
          ),
        ),
      ],
    }),
    container({
      orientation: 'horizontal',
      width: matchParent(),
      margins: { top: 10 },
      content_alignment_vertical: 'center',
      items: [
        statusButton('Free', '#FFFFFF', palette.green, statusAction('brb_free', 'available')),
        statusButton('Busy', '#FFFFFF', palette.amber, statusAction('brb_busy', 'busy')),
        statusButton('Off', '#FFFFFF', palette.muted, statusAction('brb_off', 'off')),
        container({ width: weighted(1) }),
        container({
          width: { type: 'wrap_content' },
          background: [new DivSolidBackground({ color: palette.blueSoft })],
          border: { corner_radius: 6 },
          paddings: { left: 10, right: 10, top: 5, bottom: 5 },
          actions: [
            setVar('brb_edit_id', 'kinyozi.edit_barber_id', expression('@{item.id}')),
            setVar('brb_edit_name', 'kinyozi.form_brb_name', expression('@{item.name}')),
            setVar('brb_edit_phone', 'kinyozi.form_brb_phone', expression('@{item.phone}')),
            setVar('brb_edit_pct', 'kinyozi.form_brb_pct', expression('@{toString(toInteger(item.commission_pct))}')),
            setVar('brb_edit_chair', 'kinyozi.form_brb_chair', expression('@{toString(toInteger(item.chair_no))}')),
            setVar('brb_edit_status', 'kinyozi.form_brb_status', expression('@{item.status}')),
            setVar('brb_edit_err', 'kinyozi.brb_errors', ''),
            setVar('brb_edit_open', 'kinyozi.show_barber_modal', 'open'),
          ],
          items: [new DivText({ text: 'Edit', font_size: 11, font_weight: 'bold', text_color: palette.blue })],
        }),
      ],
    }),
  ],
})

const barberModal = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 16, right: 16, top: 18, bottom: 18 },
  visibility: expression("@{kinyozi.show_barber_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'brb_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: palette.card })],
      border: { corner_radius: 18 },
      paddings: { top: 16, bottom: 16, left: 14, right: 14 },
      actions: [{ log_id: 'brb_panel_noop', url: 'app://noop' }],
      items: [
        new DivText({
          text: expression("@{kinyozi.edit_barber_id == '' ? 'Add Barber' : 'Edit Barber'}"),
          font_size: 17,
          font_weight: 'bold',
          text_color: palette.text,
          margins: { bottom: 10 },
        }),
        sectionLabel('BARBER NAME', { bottom: 4 }),
        formInput('in_brb_name', 'kinyozi.form_brb_name', 'e.g. Brian Otieno'),
        sectionLabel('PHONE', { top: 10, bottom: 4 }),
        formInput('in_brb_phone', 'kinyozi.form_brb_phone', '+254 7...', 'phone'),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 10 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'COMMISSION %', font_size: 10, font_weight: 'bold', text_color: palette.muted, margins: { bottom: 4 } }),
                formInput('in_brb_pct', 'kinyozi.form_brb_pct', '40', 'number'),
              ],
            }),
            container({ width: { type: 'fixed', value: 8 } }),
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'CHAIR NO.', font_size: 10, font_weight: 'bold', text_color: palette.muted, margins: { bottom: 4 } }),
                formInput('in_brb_chair', 'kinyozi.form_brb_chair', '1', 'number'),
              ],
            }),
          ],
        }),
        sectionLabel('STATUS', { top: 10, bottom: 4 }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            filterPill('brb_status', 'kinyozi.form_brb_status', 'Free', 'available'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('brb_status', 'kinyozi.form_brb_status', 'Busy', 'busy'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('brb_status', 'kinyozi.form_brb_status', 'Off', 'off'),
          ],
        }),
        new DivText({
          text: expression('@{kinyozi.brb_errors}'),
          font_size: 11,
          text_color: palette.red,
          margins: { top: 8 },
          visibility: expression("@{kinyozi.brb_errors != '' && kinyozi.brb_errors != '{}' ? 'visible' : 'gone'}"),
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
              actions: [setVar('close_brb_modal', 'kinyozi.show_barber_modal', 'closed')],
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
                  log_id: 'brb_upsert',
                  url: 'local-db://op/db.upsert',
                  payload: {
                    collection: 'barbers',
                    id: '@{kinyozi.edit_barber_id}',
                    data: {
                      name: '@{kinyozi.form_brb_name}',
                      phone: '@{kinyozi.form_brb_phone}',
                      commission_pct: '@{toInteger(kinyozi.form_brb_pct)}',
                      chair_no: '@{toInteger(kinyozi.form_brb_chair)}',
                      status: '@{kinyozi.form_brb_status}',
                    },
                    output: { errors_json: 'kinyozi.brb_errors' },
                  },
                },
                setVar('brb_saved_msg', 'kinyozi.status', expression("@{'Saved ' + kinyozi.form_brb_name}")),
                ...refreshAllActionSet('brb_saved'),
                setVar(
                  'brb_close',
                  'kinyozi.show_barber_modal',
                  expression("@{kinyozi.form_brb_name != '' ? 'closed' : 'open'}"),
                ),
              ],
              items: [
                new DivText({
                  text: 'Save Barber',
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

export const barbersCard = divCard({}, {
  log_id: 'kinyozi_barbers_card',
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
                'Barbers',
                expression("@{toInteger(kinyozi.barbers_count) + ' on the roster · ' + toString(toInteger(kinyozi.available_barbers)) + ' free'}"),
                container({
                  width: { type: 'wrap_content' },
                  background: [new DivSolidBackground({ color: palette.amber })],
                  border: { corner_radius: 10 },
                  paddings: { left: 12, right: 12, top: 8, bottom: 8 },
                  actions: [
                    setVar('new_brb_id', 'kinyozi.edit_barber_id', ''),
                    setVar('new_brb_name', 'kinyozi.form_brb_name', ''),
                    setVar('new_brb_phone', 'kinyozi.form_brb_phone', ''),
                    setVar('new_brb_pct', 'kinyozi.form_brb_pct', '40'),
                    setVar('new_brb_chair', 'kinyozi.form_brb_chair', expression('@{toString(toInteger(kinyozi.barbers_count) + 1)}')),
                    setVar('new_brb_status', 'kinyozi.form_brb_status', 'available'),
                    setVar('new_brb_err', 'kinyozi.brb_errors', ''),
                    setVar('new_brb_open', 'kinyozi.show_barber_modal', 'open'),
                  ],
                  items: [new DivText({ text: '+ Add', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF' })],
                }),
              ),
              new DivGallery({
                orientation: 'vertical',
                width: matchParent(),
                height: weighted(1),
                paddings: { top: 12, bottom: 12, left: 12, right: 12 },
                items: [
                  new DivText({
                    text: 'ROSTER & COMMISSIONS',
                    font_size: 11,
                    font_weight: 'bold',
                    text_color: palette.muted,
                    margins: { bottom: 8 },
                  }),
                  listBlock('kinyozi.barbers_json', barberRow, 10, 'No barbers yet — add the first chair'),
                ],
              }),
            ],
          }),
          barberModal,
        ],
      }),
    },
  ],
})
