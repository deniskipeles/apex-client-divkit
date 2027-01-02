import { DivContainer, DivText } from '@divkitframework/jsonbuilder'
import { dateField, dateInput } from '../../../core/kit/custom.ts'
import { dateAction, todayInto } from '../../../core/kit/actions.ts'
import type { DivNode } from '../../../core/kit/div.ts'

/**
 * The date plane, exercised end to end: `date_input` (the native picker), `date://now`,
 * `format`, `add`, `diff`, `compare` and a deliberately unparseable value so the card shows
 * the `INVALID` path instead of only the happy one.
 */

const readout = (label: string, value: string): DivNode =>
  new DivContainer({
    "orientation": "horizontal",
    "item_spacing": 6,
    "items": [
      new DivText({ "text": label, "font_size": 11, "text_color": "#64748B", "width": { "type": "wrap_content" } } as any),
      new DivText({ "text": value, "font_size": 11, "font_weight": "bold", "text_color": "#E0F2FE", "font_family": "monospace" } as any),
    ],
  } as any)

const button = (
  id: string,
  text: string,
  url: string,
  color: string,
): DivNode => ({
  "type": "button",
  "weight": 1,
  "id": id,
  "text": text,
  "background_color": color,
  "text_color": "#FFFFFF",
  "corner_radius": 8,
  "action": { "log_id": id, "url": url },
})

export const datesCard: DivNode = new DivContainer({
  "orientation": "vertical",
  "background": [{ "type": "solid", "color": "#0B2A3A" }],
  "corner_radius": 12,
  "paddings": { "left": 12, "right": 12, "top": 10, "bottom": 10 },
  "border": {
    "corner_radius": 12,
    "stroke": { "color": "#0EA5E9", "width": 1 },
  },
  "items": [
    new DivText({
      "text": "📅 DATE PLANE (date://now|parse|format|add|diff|compare|pick)",
      "font_size": 11,
      "font_weight": "bold",
      "text_color": "#7DD3FC",
    } as any),
    new DivText({
      "text": "Pick a day, a time and a full timestamp, then run the arithmetic below. Every output is published as user.date_*.",
      "font_size": 11,
      "text_color": "#94A3B8",
    } as any),

    new DivText({
      "text": "DAY",
      "font_size": 10,
      "font_weight": "bold",
      "text_color": "#38BDF8",
      "margins": { "top": 10, "bottom": 4 },
    } as any),
    dateField({
      variable: 'user.date_picked',
      labelVariable: 'user.date_picked_label',
      emptyLabel: 'No day picked yet',
      id: 'date_pick_day',
      placeholder: 'Pick a day',
      style: { textColor: '#E0F2FE', placeholderColor: '#7DD3FC', backgroundColor: '#082F49', borderColor: '#0EA5E9' },
      hintColor: '#7DD3FC',
      chipColor: '#E0F2FE',
      chipBackground: '#082F49',
      chipBorder: '#0EA5E9',
      on_change: [
        dateAction('format', {
          value: '@{user.date_picked}',
          input_format: 'yyyy-MM-dd',
          format: 'dd MMM yyyy',
          out: 'user.date_picked_label',
        }),
        dateAction('format', {
          value: '@{user.date_picked}',
          input_format: 'yyyy-MM-dd',
          format: 'EEEE',
          out: 'user.date_weekday_label',
        }),
      ],
      // The shortcut publishes the same three values `on_change` would, since no picker runs.
      shortcut: {
        label: 'Today',
        actions: [
          ...todayInto('user.date_picked', 'user.date_picked_label'),
          dateAction('format', {
            value: '@{user.date_picked}',
            input_format: 'yyyy-MM-dd',
            format: 'EEEE',
            out: 'user.date_weekday_label',
          }),
        ],
      },
    }),
    readout('Picked', '@{user.date_picked_label}'),
    readout('Weekday', '@{user.date_weekday_label}'),
    readout('ISO', '@{user.date_picked}'),

    new DivText({
      "text": "TIME",
      "font_size": 10,
      "font_weight": "bold",
      "text_color": "#38BDF8",
      "margins": { "top": 10, "bottom": 4 },
    } as any),
    dateInput({
      variable: 'user.date_time_picked',
      id: 'date_pick_time',
      mode: 'time',
      placeholder: 'Pick a time',
      width: { type: 'match_parent' } as any,
      style: { textColor: '#E0F2FE', placeholderColor: '#7DD3FC', backgroundColor: '#082F49', borderColor: '#0EA5E9' },
      on_change: dateAction('format', {
        value: '@{user.date_time_picked}',
        input_format: 'HH:mm',
        format: 'HH:mm',
        out: 'user.date_time_label',
      }),
    }),
    readout('Time', '@{user.date_time_label}'),

    new DivText({
      "text": "DATE + TIME (clamped 2026-01-01 .. 2026-12-31)",
      "font_size": 10,
      "font_weight": "bold",
      "text_color": "#38BDF8",
      "margins": { "top": 10, "bottom": 4 },
    } as any),
    dateInput({
      variable: 'user.date_dt_picked',
      id: 'date_pick_dt',
      mode: 'datetime',
      minDate: '2026-01-01',
      maxDate: '2026-12-31',
      placeholder: 'Pick a timestamp',
      width: { type: 'match_parent' } as any,
      style: { textColor: '#E0F2FE', placeholderColor: '#7DD3FC', backgroundColor: '#082F49', borderColor: '#0EA5E9' },
      on_change: dateAction('format', {
        value: '@{user.date_dt_picked}',
        input_format: 'yyyy-MM-dd HH:mm',
        format: "dd MMM yyyy 'at' HH:mm",
        out: 'user.date_dt_label',
      }),
    }),
    readout('Stamp', '@{user.date_dt_label}'),

    new DivText({
      "text": "ARITHMETIC",
      "font_size": 10,
      "font_weight": "bold",
      "text_color": "#38BDF8",
      "margins": { "top": 12, "bottom": 4 },
    } as any),
    new DivContainer({
      "orientation": "horizontal",
      "item_spacing": 8,
      "items": [
        button('date_btn_today', 'Today', 'date://now?format=yyyy-MM-dd&out=user.date_today', '#0284C7'),
        button(
          'date_btn_plus7',
          '+7 days',
          'date://add?value=@{user.date_today}&input_format=yyyy-MM-dd&days=7&format=dd MMM yyyy&out=user.date_plus7',
          '#0369A1',
        ),
      ],
    }),
    new DivContainer({
      "orientation": "horizontal",
      "item_spacing": 8,
      "margins": { "top": 8 },
      "items": [
        button(
          'date_btn_diff',
          'Days since',
          'date://diff?from=@{user.date_picked}&to=@{user.date_today}&unit=days&out=user.date_diff',
          '#0F766E',
        ),
        button(
          'date_btn_compare',
          'Compare',
          'date://compare?a=@{user.date_picked}&b=@{user.date_today}&out=user.date_relation',
          '#155E75',
        ),
      ],
    }),
    new DivContainer({
      "orientation": "horizontal",
      "item_spacing": 8,
      "margins": { "top": 8 },
      "items": [
        button(
          'date_btn_bad',
          'Bad input',
          'date://parse?value=not-a-date&out=user.date_parse_status',
          '#B91C1C',
        ),
        button(
          'date_btn_tomorrow',
          'Tomorrow',
          'date://add?value=@{user.date_today}&input_format=yyyy-MM-dd&days=1&format=dd MMM yyyy&out=user.date_tomorrow',
          '#1D4ED8',
        ),
      ],
    }),

    new DivText({
      "text": "OUTPUTS",
      "font_size": 10,
      "font_weight": "bold",
      "text_color": "#38BDF8",
      "margins": { "top": 12, "bottom": 4 },
    } as any),
    readout('Today', '@{user.date_today}'),
    readout('+7 days', '@{user.date_plus7}'),
    readout('Tomorrow', '@{user.date_tomorrow}'),
    readout('Days since', '@{user.date_diff}'),
    readout('Relation', '@{user.date_relation}'),
    readout('Bad parse', '@{user.date_parse_status}'),
    readout('Error', '@{user.date_error}'),
    readout('Epoch ms', '@{user.date_epoch_ms}'),
    readout('Day of week', '@{user.date_day_of_week}'),
    readout('Status', '@{user.date_status}'),
  ],
} as any)
