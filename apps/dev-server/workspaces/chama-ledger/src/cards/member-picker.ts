import {
  DivSolidBackground,
  DivText,
  NumberVariable,
  StringVariable,
  expression,
} from '@divkitframework/jsonbuilder'
import { fixed, matchParent, weighted } from '../../../core/kit/div.ts'
import { searchInput } from '../../../core/kit/custom.ts'
import { container, icon, listBlock, setVar } from './shared.ts'
import { membersListQuery, membersSearchQuery } from '../queries.ts'
import { scrollPanel } from '../../../core/kit/div.ts'

/**
 * "Choose member" — one picker modal per form that needs a member, never a typed id.
 *
 * A form that asks an operator to type `mem_4` cannot be used: the id is the store's, not the
 * club's vocabulary, and a typo is a contribution posted against nobody. The picker lists the
 * members the register shows, narrows while typing, and writes the row's id *and* name into the
 * form, so the row a contribution lands on is the member the operator picked.
 */
export interface MemberPickerSpec {
  /** Variable prefix and log-id prefix for this picker, e.g. `tx_member`. */
  key: string
  title: string
  /** Where the picked member lands. */
  idVariable: string
  nameVariable: string
  /** Shown on the closed field, e.g. "Club-wide (no member)". */
  emptyLabel: string
  /** Offer a "no member" row (a club-wide expense has no member behind it). */
  allowNone?: boolean
}

const openVariable = (spec: MemberPickerSpec) => `chama.${spec.key}_open`
const jsonVariable = (spec: MemberPickerSpec) => `chama.${spec.key}_json`
const countVariable = (spec: MemberPickerSpec) => `chama.${spec.key}_count`
const searchVariable = (spec: MemberPickerSpec) => `chama.${spec.key}_search`

export const memberPickerVariables = (spec: MemberPickerSpec) => [
  new StringVariable({ name: openVariable(spec), value: 'closed' }),
  new StringVariable({ name: jsonVariable(spec), value: '[]' }),
  new NumberVariable({ name: countVariable(spec), value: 0 }),
  new StringVariable({ name: searchVariable(spec), value: '' }),
]

const listQueryAction = (spec: MemberPickerSpec, logId: string) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...membersListQuery('active'),
    output: { _json: jsonVariable(spec), _count: countVariable(spec) },
  },
})

const searchQueryAction = (spec: MemberPickerSpec, logId: string, term: string) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...membersSearchQuery(term),
    output: { _json: jsonVariable(spec), _count: countVariable(spec) },
  },
})

/** Opens the sheet with the full list, clearing the previous search so it cannot reopen narrowed. */
export const openMemberPickerActions = (spec: MemberPickerSpec) => [
  setVar(`${spec.key}_clear_search`, searchVariable(spec), ''),
  listQueryAction(spec, `${spec.key}_open_list`),
  setVar(`${spec.key}_open`, openVariable(spec), 'open'),
]

const pickActions = (spec: MemberPickerSpec) => [
  setVar(`${spec.key}_pick_id`, spec.idVariable, expression('@{item.id}')),
  setVar(`${spec.key}_pick_name`, spec.nameVariable, expression('@{item.name}')),
  setVar(`${spec.key}_pick_close`, openVariable(spec), 'closed'),
]

const memberRow = (spec: MemberPickerSpec) =>
  container({
    orientation: 'horizontal',
    width: matchParent(),
    background: [
      new DivSolidBackground({
        color: expression(`@{${spec.idVariable} == item.id ? '#DCFCE7' : '#FFFFFF'}`),
      }),
    ],
    border: {
      corner_radius: 12,
      stroke: { color: expression(`@{${spec.idVariable} == item.id ? '#059669' : '#E2E8F0'}`), width: 1.5 },
    },
    paddings: { left: 12, right: 12, top: 10, bottom: 10 },
    content_alignment_vertical: 'center',
    actions: pickActions(spec),
    items: [
      container({
        orientation: 'vertical',
        width: weighted(1),
        items: [
          new DivText({ text: expression('@{item.name}'), font_size: 14, font_weight: 'bold', text_color: '#0F172A' }),
          new DivText({
            text: expression('@{item.member_no + (item.phone != \'\' ? \' • \' + item.phone : \'\')}'),
            font_size: 11,
            text_color: '#64748B',
            margins: { top: 2 },
          }),
        ],
      }),
      icon('check', expression(`@{${spec.idVariable} == item.id ? '#059669' : '#CBD5E1'}`), 18),
    ],
  })

/** The "no member" row: a club-wide expense has no member behind it. */
const noneRow = (spec: MemberPickerSpec) =>
  container({
    orientation: 'horizontal',
    width: matchParent(),
    background: [
      new DivSolidBackground({
        color: expression(`@{${spec.idVariable} == '' ? '#DCFCE7' : '#FFFFFF'}`),
      }),
    ],
    border: {
      corner_radius: 12,
      stroke: { color: expression(`@{${spec.idVariable} == '' ? '#059669' : '#E2E8F0'}`), width: 1.5 },
    },
    paddings: { left: 12, right: 12, top: 10, bottom: 10 },
    content_alignment_vertical: 'center',
    actions: [
      setVar(`${spec.key}_none_id`, spec.idVariable, ''),
      setVar(`${spec.key}_none_close`, openVariable(spec), 'closed'),
    ],
    items: [
      container({
        orientation: 'vertical',
        width: weighted(1),
        items: [
          new DivText({ text: 'Club-wide (no member)', font_size: 14, font_weight: 'bold', text_color: '#0F172A' }),
          new DivText({
            text: 'An expense the group pays as a whole',
            font_size: 11,
            text_color: '#64748B',
            margins: { top: 2 },
          }),
        ],
      }),
    ],
  })

/** The closed field a form shows in place of a text input. */
export const memberPickerField = (spec: MemberPickerSpec) =>
  container({
    orientation: 'horizontal',
    width: matchParent(),
    height: fixed(44),
    margins: { top: 8 },
    paddings: { left: 12, right: 12 },
    background: [new DivSolidBackground({ color: '#F8FAFC' })],
    border: { corner_radius: 10, stroke: { color: '#CBD5E1', width: 1 } },
    content_alignment_vertical: 'center',
    actions: openMemberPickerActions(spec),
    items: [
      icon('person', '#64748B', 16, { right: 8 }),
      new DivText({
        text: expression(
          `@{${spec.idVariable} != '' ? ${spec.nameVariable} : '${spec.emptyLabel}'}`,
        ),
        font_size: 13,
        text_color: expression(`@{${spec.idVariable} != '' ? '#0F172A' : '#64748B'}`),
        width: weighted(1),
      }),
      new DivText({ text: 'Choose', font_size: 12, font_weight: 'bold', text_color: '#059669' }),
    ],
  })

/** The scrim + sheet; mount it beside the form's own modal in the card root. */
export const memberPickerModal = (spec: MemberPickerSpec) =>
  container({
    orientation: 'vertical',
    width: matchParent(),
    height: matchParent(),
    background: [new DivSolidBackground({ color: '#990F172A' })],
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    paddings: { left: 18, right: 18, top: 20, bottom: 20 },
    visibility: expression(`@{${openVariable(spec)} == 'open' ? 'visible' : 'gone'}`),
    actions: [{ log_id: `${spec.key}_scrim_noop`, url: 'app://noop' }],
    items: [
      scrollPanel({
        orientation: 'vertical',
        width: matchParent(),
        background: [new DivSolidBackground({ color: '#FFFFFF' })],
        border: { corner_radius: 18 },
        paddings: { top: 18, bottom: 18, left: 16, right: 16 },
        actions: [{ log_id: `${spec.key}_panel_noop`, url: 'app://noop' }],
        items: [
          container({
            orientation: 'horizontal',
            width: matchParent(),
            content_alignment_vertical: 'center',
            items: [
              container({
                orientation: 'vertical',
                width: weighted(1),
                items: [
                  new DivText({ text: spec.title, font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
                  new DivText({
                    text: expression(`@{toString(toInteger(${countVariable(spec)})) + ' member(s)'}`),
                    font_size: 12,
                    text_color: '#059669',
                    font_weight: 'bold',
                    margins: { top: 2 },
                  }),
                ],
              }),
              container({
                width: fixed(30),
                height: fixed(30),
                background: [new DivSolidBackground({ color: '#F1F5F9' })],
                border: { corner_radius: 15 },
                content_alignment_horizontal: 'center',
                content_alignment_vertical: 'center',
                actions: [setVar(`${spec.key}_close_x`, openVariable(spec), 'closed')],
                items: [icon('close', '#0F172A', 16)],
              }),
            ],
          }),
          container({
            width: matchParent(),
            margins: { top: 10 },
            items: [
              searchInput({
                variable: searchVariable(spec),
                placeholder: 'Search name, number or phone',
                debounceMs: 250,
                on_search: [searchQueryAction(spec, `${spec.key}_typed`, `@{${searchVariable(spec)}}`)],
                on_clear: [listQueryAction(spec, `${spec.key}_cleared`)],
                id: `${spec.key}_search`,
              }),
            ],
          }),
          container({
            orientation: 'vertical',
            width: matchParent(),
            margins: { top: 12 },
            items: [
              ...(spec.allowNone ? [noneRow(spec), container({ width: matchParent(), height: fixed(8) })] : []),
              listBlock(jsonVariable(spec), memberRow(spec), 8, 'No member matches this search'),
            ],
          }),
          container({
            width: matchParent(),
            height: fixed(42),
            margins: { top: 14 },
            background: [new DivSolidBackground({ color: '#F1F5F9' })],
            border: { corner_radius: 10 },
            content_alignment_horizontal: 'center',
            content_alignment_vertical: 'center',
            actions: [setVar(`${spec.key}_close`, openVariable(spec), 'closed')],
            items: [
              new DivText({
                text: 'Close',
                font_size: 13,
                font_weight: 'bold',
                text_color: '#475569',
                text_alignment_horizontal: 'center',
              }),
            ],
          }),
        ],
      }),
    ],
  })
