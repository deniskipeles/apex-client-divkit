import {
  BooleanVariable,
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
import { searchInput } from '../../../core/kit/custom.ts'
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
import { servicesSearchQuery } from '../queries.ts'
import { scrollPanel } from '../../../core/kit/div.ts'

const variables = [
  new StringVariable({ name: 'kinyozi.status', value: 'Chair queue ready' }),
  new StringVariable({ name: 'kinyozi.svc_search', value: '' }),
  new StringVariable({ name: 'kinyozi.services_json', value: '[]' }),
  new NumberVariable({ name: 'kinyozi.services_count', value: 0 }),
  new StringVariable({ name: 'kinyozi.show_service_modal', value: 'closed' }),
  new StringVariable({ name: 'kinyozi.edit_service_id', value: '' }),
  new StringVariable({ name: 'kinyozi.form_svc_name', value: '' }),
  new StringVariable({ name: 'kinyozi.form_svc_category', value: 'Haircut' }),
  new StringVariable({ name: 'kinyozi.form_svc_price', value: '0' }),
  new StringVariable({ name: 'kinyozi.form_svc_duration', value: '20' }),
  new BooleanVariable({ name: 'kinyozi.form_svc_active', value: true }),
  new StringVariable({ name: 'kinyozi.svc_errors', value: '' }),
  new StringVariable({ name: 'user.engine_error', value: '' }),
]

const searchAction = (logId: string) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...servicesSearchQuery('@{kinyozi.svc_search}'),
    output: { _json: 'kinyozi.services_json', _count: 'kinyozi.services_count' },
  },
})

/** Boolean pill: `filterPill` compares strings, an `active` flag needs a real boolean. */
const togglePill = (logId: string, varName: string, label: string, value: boolean) =>
  container({
    width: weighted(1),
    height: { type: 'fixed', value: 34 },
    border: {
      corner_radius: 8,
      stroke: { color: expression(`@{${varName} == ${value} ? '${palette.ink}' : '${palette.border}'}`), width: 1 },
    },
    background: [
      { type: 'solid', color: expression(`@{${varName} == ${value} ? '${palette.ink}' : '${palette.card}'}`) },
    ],
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions: [setVar(logId, varName, value, 'boolean')],
    items: [
      new DivText({
        text: label,
        font_size: 11,
        font_weight: 'bold',
        width: matchParent(),
        text_color: expression(`@{${varName} == ${value} ? '#FFFFFF' : '${palette.muted}'}`),
        text_alignment_horizontal: 'center',
        max_lines: 1,
      }),
    ],
  })

const serviceRow = container({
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
              text: expression('@{item.name}'),
              font_size: 14,
              font_weight: 'bold',
              text_color: palette.text,
              max_lines: 1,
            }),
            new DivText({
              text: expression("@{item.category + ' • ' + toString(toInteger(item.duration_min)) + ' min'}" ),
              font_size: 11,
              text_color: palette.muted,
              margins: { top: 2 },
              max_lines: 1,
            }),
          ],
        }),
        new DivText({
          text: expression("@{'KES ' + toString(item.price)}"),
          font_size: 14,
          font_weight: 'bold',
          text_color: palette.ink,
          width: { type: 'wrap_content' },
        }),
      ],
    }),
    container({
      orientation: 'horizontal',
      width: matchParent(),
      content_alignment_vertical: 'center',
      margins: { top: 10 },
      items: [
        statusBadge(
          expression("@{item.active == true ? 'ON THE MENU' : 'HIDDEN'}"),
          expression(`@{item.active == true ? '${palette.greenSoft}' : '#F1F5F9'}`),
          expression(`@{item.active == true ? '${palette.green}' : '${palette.muted}'}`),
        ),
        container({ width: weighted(1) }),
        container({
          width: { type: 'wrap_content' },
          background: [new DivSolidBackground({ color: palette.blueSoft })],
          border: { corner_radius: 6 },
          paddings: { left: 10, right: 10, top: 5, bottom: 5 },
          margins: { right: 6 },
          actions: [
            setVar('svc_edit_id', 'kinyozi.edit_service_id', expression('@{item.id}')),
            setVar('svc_edit_name', 'kinyozi.form_svc_name', expression('@{item.name}')),
            setVar('svc_edit_cat', 'kinyozi.form_svc_category', expression('@{item.category}')),
            setVar('svc_edit_price', 'kinyozi.form_svc_price', expression('@{toString(toInteger(item.price))}')),
            setVar('svc_edit_dur', 'kinyozi.form_svc_duration', expression('@{toString(toInteger(item.duration_min))}')),
            setVar('svc_edit_active', 'kinyozi.form_svc_active', expression('@{item.active == true}'), 'boolean'),
            setVar('svc_edit_err', 'kinyozi.svc_errors', ''),
            setVar('svc_edit_open', 'kinyozi.show_service_modal', 'open'),
          ],
          items: [new DivText({ text: 'Edit', font_size: 11, font_weight: 'bold', text_color: palette.blue })],
        }),
        container({
          width: { type: 'wrap_content' },
          background: [new DivSolidBackground({ color: palette.redSoft })],
          border: { corner_radius: 6 },
          paddings: { left: 10, right: 10, top: 5, bottom: 5 },
          actions: [
            {
              log_id: 'svc_delete',
              url: 'local-db://op/db.delete',
              payload: { collection: 'services', id: '@{item.id}' },
            },
            setVar('svc_delete_msg', 'kinyozi.status', 'Service menu updated'),
            ...refreshAllActionSet('svc_deleted'),
          ],
          items: [new DivText({ text: 'Delete', font_size: 11, font_weight: 'bold', text_color: palette.red })],
        }),
      ],
    }),
  ],
})

const serviceModal = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 16, right: 16, top: 18, bottom: 18 },
  visibility: expression("@{kinyozi.show_service_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'svc_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: palette.card })],
      border: { corner_radius: 18 },
      paddings: { top: 16, bottom: 16, left: 14, right: 14 },
      actions: [{ log_id: 'svc_panel_noop', url: 'app://noop' }],
      items: [
        new DivText({
          text: expression("@{kinyozi.edit_service_id == '' ? 'Add Service' : 'Edit Service'}"),
          font_size: 17,
          font_weight: 'bold',
          text_color: palette.text,
          margins: { bottom: 10 },
        }),
        sectionLabel('SERVICE NAME', { bottom: 4 }),
        formInput('in_svc_name', 'kinyozi.form_svc_name', 'e.g. Fade Cut'),
        sectionLabel('CATEGORY', { top: 10, bottom: 4 }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            filterPill('svc_cat', 'kinyozi.form_svc_category', 'Haircut', 'Haircut'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('svc_cat', 'kinyozi.form_svc_category', 'Beard', 'Beard'),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 6 },
          items: [
            filterPill('svc_cat', 'kinyozi.form_svc_category', 'Kids', 'Kids'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('svc_cat', 'kinyozi.form_svc_category', 'Grooming', 'Grooming'),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 10 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'PRICE (KES)', font_size: 10, font_weight: 'bold', text_color: palette.muted, margins: { bottom: 4 } }),
                formInput('in_svc_price', 'kinyozi.form_svc_price', '300', 'number'),
              ],
            }),
            container({ width: { type: 'fixed', value: 8 } }),
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'MINUTES', font_size: 10, font_weight: 'bold', text_color: palette.muted, margins: { bottom: 4 } }),
                formInput('in_svc_duration', 'kinyozi.form_svc_duration', '20', 'number'),
              ],
            }),
          ],
        }),
        sectionLabel('ON THE MENU', { top: 10, bottom: 4 }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            togglePill('svc_on', 'kinyozi.form_svc_active', 'Active', true),
            container({ width: { type: 'fixed', value: 6 } }),
            togglePill('svc_off', 'kinyozi.form_svc_active', 'Hidden', false),
          ],
        }),
        new DivText({
          text: expression('@{kinyozi.svc_errors}'),
          font_size: 11,
          text_color: palette.red,
          margins: { top: 8 },
          visibility: expression("@{kinyozi.svc_errors != '' && kinyozi.svc_errors != '{}' ? 'visible' : 'gone'}"),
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
              actions: [setVar('close_svc_modal', 'kinyozi.show_service_modal', 'closed')],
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
                  log_id: 'svc_upsert',
                  url: 'local-db://op/db.upsert',
                  payload: {
                    collection: 'services',
                    id: '@{kinyozi.edit_service_id}',
                    data: {
                      name: '@{kinyozi.form_svc_name}',
                      category: '@{kinyozi.form_svc_category}',
                      price: '@{toInteger(kinyozi.form_svc_price)}',
                      duration_min: '@{toInteger(kinyozi.form_svc_duration)}',
                      active: '@{kinyozi.form_svc_active}',
                    },
                    output: { errors_json: 'kinyozi.svc_errors' },
                  },
                },
                setVar('svc_saved_msg', 'kinyozi.status', expression("@{'Saved ' + kinyozi.form_svc_name}")),
                ...refreshAllActionSet('svc_saved'),
                setVar(
                  'svc_close',
                  'kinyozi.show_service_modal',
                  expression("@{kinyozi.form_svc_name != '' ? 'closed' : 'open'}"),
                ),
              ],
              items: [
                new DivText({
                  text: 'Save Service',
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

export const servicesCard = divCard({}, {
  log_id: 'kinyozi_services_card',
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
                'Services',
                expression('@{toInteger(kinyozi.services_count)} on the menu'),
                container({
                  width: { type: 'wrap_content' },
                  background: [new DivSolidBackground({ color: palette.amber })],
                  border: { corner_radius: 10 },
                  paddings: { left: 12, right: 12, top: 8, bottom: 8 },
                  actions: [
                    setVar('new_svc_id', 'kinyozi.edit_service_id', ''),
                    setVar('new_svc_name', 'kinyozi.form_svc_name', ''),
                    setVar('new_svc_cat', 'kinyozi.form_svc_category', 'Haircut'),
                    setVar('new_svc_price', 'kinyozi.form_svc_price', '300'),
                    setVar('new_svc_dur', 'kinyozi.form_svc_duration', '20'),
                    setVar('new_svc_active', 'kinyozi.form_svc_active', true, 'boolean'),
                    setVar('new_svc_err', 'kinyozi.svc_errors', ''),
                    setVar('new_svc_open', 'kinyozi.show_service_modal', 'open'),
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
                  container({
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { bottom: 12 },
                    content_alignment_vertical: 'center',
                    items: [
                      searchInput({
                        variable: 'kinyozi.svc_search',
                        placeholder: 'Search services',
                        debounceMs: 300,
                        on_search: [searchAction('svc_typed')],
                        on_clear: [searchAction('svc_cleared')],
                        id: 'svc_search_in',
                        width: weighted(1),
                      }),
                      container({
                        width: { type: 'wrap_content' },
                        height: { type: 'fixed', value: 40 },
                        margins: { left: 8 },
                        paddings: { left: 14, right: 14 },
                        background: [new DivSolidBackground({ color: palette.ink })],
                        border: { corner_radius: 10 },
                        content_alignment_horizontal: 'center',
                        content_alignment_vertical: 'center',
                        actions: [searchAction('svc_find')],
                        items: [new DivText({ text: 'Find', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF' })],
                      }),
                    ],
                  }),
                  listBlock('kinyozi.services_json', serviceRow, 10, 'No services match — add one to start the menu'),
                ],
              }),
            ],
          }),
          serviceModal,
        ],
      }),
    },
  ],
})
