import {
  BooleanVariable,
  DivGallery,
  NumberVariable,
  StringVariable,
  divCard,
  expression,
  fixed,
  matchParent,
  weighted,
  wrapContent,
} from '@divkitframework/jsonbuilder'
import {
  C,
  box,
  card,
  earnTodayExpr,
  formInput,
  headerPill,
  icon,
  kes,
  listBlock,
  ROUTE_PREVIEW_LIMIT,
  refreshRouteListsActions,
  refreshTripsActions,
  sectionHeader,
  setVar,
  solid,
  lastUsedExpr,
  stampExpr,
  todayExpr,
  tripCountExpr,
  txt,
} from './shared.ts'
import { searchInput } from '../../../core/kit/custom.ts'
import { scrollPanel } from '../../../core/kit/div.ts'
import { routesSearch, topRoutesQuery } from '../queries.ts'

const FARES = [50, 100, 150, 200, 300]

const variables = [
  new StringVariable({ name: 'user.today', value: '' }),
  new StringVariable({ name: 'user.top_routes_json', value: '[]' }),
  new NumberVariable({ name: 'user.top_routes_count', value: 0 }),
  new StringVariable({ name: 'user.route_preview_json', value: '[]' }),
  new NumberVariable({ name: 'user.route_preview_count', value: 0 }),
  new StringVariable({ name: 'user.route_modal_json', value: '[]' }),
  new NumberVariable({ name: 'user.route_modal_count', value: 0 }),
  new StringVariable({ name: 'user.route_search', value: '' }),
  new StringVariable({ name: 'user.show_routes_modal', value: 'closed' }),
  new StringVariable({ name: 'user.trip_route_id', value: '' }),
  // The route whose row was long-pressed; that row shows its Delete chip until another is armed.
  new StringVariable({ name: 'user.route_arm_delete', value: '' }),
  new StringVariable({ name: 'user.trip_route_label', value: 'Select a route' }),
  new NumberVariable({ name: 'user.trip_route_uses', value: 0 }),
  new NumberVariable({ name: 'user.trip_fare', value: 0 }),
  new StringVariable({ name: 'user.trip_method', value: 'cash' }),
  new StringVariable({ name: 'user.trip_status', value: 'Pick a route and fare' }),
  new NumberVariable({ name: 'user.last_fare', value: 0 }),
  new StringVariable({ name: 'user.last_route_label', value: '' }),
  new StringVariable({ name: 'user.last_method', value: 'cash' }),
  new StringVariable({ name: 'user.show_saved_modal', value: 'closed' }),
  new StringVariable({ name: 'user.show_route_modal', value: 'closed' }),
  new StringVariable({ name: 'user.new_route_label', value: '' }),
  new StringVariable({ name: 'user.new_route_fare', value: '' }),
  new StringVariable({ name: 'user.route_error', value: '' }),
  new BooleanVariable({ name: 'user.route_save_ok', value: false }),
]

/**
 * A saved route row; tapping it fills the trip form from `item`.
 *
 * Row values from `json_list` land as `integer` DivKit values. DivKit 33.13's
 * `toInteger(...)` only accepts `number | string | boolean`, so integer row fields are
 * widened with `+ 0.0` before conversion, and writes into `NumberVariable`s are typed as
 * `'number'` (never `'integer'`) to match the declared variable type.
 */
const routeRowCard = box({
  orientation: 'horizontal',
  width: matchParent(),
  background: [solid(expression("@{user.trip_route_id == item.id ? '#ECFDF5' : '#FFFFFF'}"))],
  border: {
    corner_radius: 12,
    stroke: {
      color: expression("@{user.trip_route_id == item.id ? '#059669' : '#E2E8F0'}"),
      width: 1.5,
    },
  },
  paddings: { left: 12, right: 12, top: 10, bottom: 10 },
  content_alignment_vertical: 'center',
  actions: [
    setVar('pick_route_id', 'user.trip_route_id', expression('@{item.id}')),
    setVar('pick_route_label', 'user.trip_route_label', expression('@{item.label}')),
    setVar('pick_route_uses', 'user.trip_route_uses', expression('@{item.use_count + 0.0}'), 'number'),
    setVar(
      'pick_route_fare',
      'user.trip_fare',
      expression('@{item.last_fare > 0 ? item.last_fare + 0.0 : user.trip_fare}'),
      'number',
    ),
    setVar('pick_route_status', 'user.trip_status', expression("@{'Route: ' + item.label}")),
    setVar('pick_route_close_modal', 'user.show_routes_modal', 'closed'),
    // Picking a route is using it: the stamp makes it the first of the two preview rows, so the
    // selection is always on screen instead of ranked below the fold.
    {
      log_id: 'pick_route_touch',
      url: 'local-db://op/db.update',
      payload: {
        collection: 'routes',
        id: '@{item.id}',
        data: { last_used: lastUsedExpr },
      },
    },
    ...refreshRouteListsActions('pick_route_touch'),
  ],
  // A long press arms this row's Delete chip; nothing is removed until it is tapped.
  longtap_actions: [setVar('arm_route_delete', 'user.route_arm_delete', expression('@{item.id}'))],
  items: [
    box({
      width: fixed(34),
      height: fixed(34),
      background: [solid(expression("@{user.trip_route_id == item.id ? '#D1FAE5' : '#F1F5F9'}"))],
      border: { corner_radius: 10 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      margins: { right: 10 },
      items: [
        icon('location', expression("@{user.trip_route_id == item.id ? '#047857' : '#64748B'}"), 18),
      ],
    }),
    box({
      orientation: 'vertical',
      width: weighted(1),
      margins: { right: 8 },
      items: [
        txt({
          text: expression('@{item.label}'),
          font_size: 14,
          font_weight: 'bold',
          text_color: expression("@{user.trip_route_id == item.id ? '#047857' : '#0F172A'}"),
          max_lines: 1,
        }),
        txt({
          text: expression(
            "@{toString(toInteger(item.use_count + 0.0)) + ' trips' + (item.last_fare > 0 ? ' • usual KES ' + toString(toInteger(item.last_fare + 0.0)) : '')}",
          ),
          font_size: 11,
          text_color: C.muted,
          margins: { top: 2 },
          max_lines: 1,
        }),
      ],
    }),
    box({
      width: fixed(72),
      height: fixed(30),
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      visibility: expression("@{user.route_arm_delete == item.id ? 'visible' : 'gone'}"),
      background: [solid(expression("@{'#FEE2E2'}"))],
      border: { corner_radius: 8, stroke: { color: '#FCA5A5', width: 1 } },
      actions: [
        {
          log_id: 'delete_route',
          url: 'local-db://op/db.delete',
          payload: { collection: 'routes', id: '@{item.id}' },
        },
        setVar('clear_route_arm', 'user.route_arm_delete', ''),
        setVar(
          'clear_deleted_route_selection',
          'user.trip_route_label',
          expression("@{user.trip_route_id == item.id ? 'Select a route' : user.trip_route_label}"),
        ),
        setVar(
          'clear_deleted_route_id',
          'user.trip_route_id',
          expression("@{user.trip_route_id == item.id ? '' : user.trip_route_id}"),
        ),
        setVar('deleted_route_status', 'user.trip_status', expression("@{'Removed ' + item.label}")),
        ...refreshRouteListsActions('delete_route_refresh'),
      ],
      items: [txt({ width: wrapContent(), text: 'Delete', font_size: 12, font_weight: 'bold', text_color: '#B91C1C' })],
    }),
    box({
      width: fixed(24),
      height: fixed(30),
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      visibility: expression("@{user.route_arm_delete == item.id ? 'gone' : 'visible'}"),
      items: [icon('check', expression("@{user.trip_route_id == item.id ? '#059669' : '#CBD5E1'}"), 18)],
    }),
  ],
})

/**
 * The all-routes modal's list: the full ranking when it opens, the search result while typing.
 * `term` is a card expression, so the query sees what the search box just wrote.
 */
const routesModalQuery = (logId: string, term?: string) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...(term ? routesSearch(term, 50) : topRoutesQuery(50)),
    output: { _json: 'user.route_modal_json', _count: 'user.route_modal_count' },
  },
})

/** Clearing the box first keeps the modal from reopening on the last search. */
const openRoutesModalActions = [
  setVar('routes_modal_clear_search', 'user.route_search', ''),
  routesModalQuery('routes_modal_open'),
  setVar('routes_modal_open', 'user.show_routes_modal', 'open'),
]

/** Sits under the two preview rows; only exists when there is something left to show. */
const moreRoutesButton = box({
  orientation: 'horizontal',
  width: matchParent(),
  height: fixed(44),
  margins: { top: 8 },
  background: [solid(C.surfaceAlt)],
  border: { corner_radius: 10, stroke: { color: C.line, width: 1 } },
  content_alignment_vertical: 'center',
  paddings: { left: 12, right: 12 },
  visibility: expression(
    `@{toInteger(user.top_routes_count) > ${ROUTE_PREVIEW_LIMIT} ? 'visible' : 'gone'}`,
  ),
  actions: openRoutesModalActions,
  items: [
    icon('list', C.primary, 16, { right: 8 }),
    txt({
      width: weighted(1),
      text: 'All saved routes',
      font_size: 13,
      font_weight: 'bold',
      text_color: C.body,
    }),
    txt({
      width: wrapContent(),
      text: expression(`@{toString(toInteger(user.top_routes_count)) + ' saved'}`),
      font_size: 12,
      font_weight: 'bold',
      text_color: C.primary,
      margins: { right: 4 },
    }),
    icon('chevron_right', C.muted, 16),
  ],
})

const fareChips = box({
  orientation: 'horizontal',
  width: matchParent(),
  margins: { top: 10 },
  items: FARES.map((f, k) =>
    box({
      width: weighted(1),
      height: fixed(38),
      background: [
        solid(expression(`@{toInteger(user.trip_fare) == ${f} ? '${C.tint}' : '${C.surface}'}`)),
      ],
      border: {
        corner_radius: 10,
        stroke: {
          color: expression(`@{toInteger(user.trip_fare) == ${f} ? '${C.primary}' : '${C.line}'}`),
          width: 1.5,
        },
      },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      margins: k === FARES.length - 1 ? undefined : { right: 6 },
      actions: [setVar(`fare_${f}`, 'user.trip_fare', f, 'number')],
      items: [
        txt({
          width: wrapContent(),
          text: `${f}`,
          font_size: 13,
          font_weight: 'bold',
          text_color: expression(`@{toInteger(user.trip_fare) == ${f} ? '${C.onTint}' : '${C.body}'}`),
        }),
      ],
    }),
  ),
})

const stepperRow = box({
  orientation: 'horizontal',
  width: matchParent(),
  content_alignment_vertical: 'center',
  margins: { top: 12 },
  items: [
    box({
      width: fixed(42),
      height: fixed(42),
      background: [solid(C.dangerTint)],
      border: { corner_radius: 10 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      actions: [
        setVar(
          'trip_fare_minus',
          'user.trip_fare',
          expression('@{user.trip_fare >= 10.0 ? user.trip_fare - 10.0 : 0.0}'),
          'number',
        ),
      ],
      items: [icon('remove', C.danger, 20)],
    }),
    box({
      width: weighted(1),
      content_alignment_horizontal: 'center',
      items: [
        txt({
          width: wrapContent(),
          text: expression("@{'KES ' + toString(toInteger(user.trip_fare))}"),
          font_size: 22,
          font_weight: 'bold',
          text_color: C.ink,
        }),
      ],
    }),
    box({
      width: fixed(42),
      height: fixed(42),
      background: [solid(C.primary)],
      border: { corner_radius: 10 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      actions: [
        setVar('trip_fare_plus', 'user.trip_fare', expression('@{user.trip_fare + 10.0}'), 'number'),
      ],
      items: [icon('add', '#FFFFFF', 20)],
    }),
  ],
})

const methodRow = box({
  orientation: 'horizontal',
  width: matchParent(),
  margins: { top: 10 },
  items: [
    box({
      orientation: 'horizontal',
      width: weighted(1),
      height: fixed(46),
      background: [
        solid(expression(`@{user.trip_method == 'cash' ? '${C.amberSoft}' : '${C.surface}'}`)),
      ],
      border: {
        corner_radius: 12,
        stroke: {
          color: expression(`@{user.trip_method == 'cash' ? '${C.amber}' : '${C.line}'}`),
          width: 1.5,
        },
      },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      margins: { right: 8 },
      actions: [setVar('trip_method_cash', 'user.trip_method', 'cash')],
      items: [
        icon(
          'cash',
          expression(`@{user.trip_method == 'cash' ? '${C.amberInk}' : '${C.muted}'}`),
          18,
          { right: 6 },
        ),
        txt({
          width: wrapContent(),
          text: 'Cash',
          font_size: 14,
          font_weight: 'bold',
          text_color: expression(`@{user.trip_method == 'cash' ? '${C.amberInk}' : '${C.body}'}`),
        }),
      ],
    }),
    box({
      orientation: 'horizontal',
      width: weighted(1),
      height: fixed(46),
      background: [solid(expression(`@{user.trip_method == 'mpesa' ? '${C.tint}' : '${C.surface}'}`))],
      border: {
        corner_radius: 12,
        stroke: {
          color: expression(`@{user.trip_method == 'mpesa' ? '${C.primary}' : '${C.line}'}`),
          width: 1.5,
        },
      },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      actions: [setVar('trip_method_mpesa', 'user.trip_method', 'mpesa')],
      items: [
        icon(
          'payment',
          expression(`@{user.trip_method == 'mpesa' ? '${C.onTint}' : '${C.muted}'}`),
          18,
          { right: 6 },
        ),
        txt({
          width: wrapContent(),
          text: 'M-Pesa',
          font_size: 14,
          font_weight: 'bold',
          text_color: expression(`@{user.trip_method == 'mpesa' ? '${C.onTint}' : '${C.body}'}`),
        }),
      ],
    }),
  ],
})

const canRecord = "user.trip_route_id != '' && toInteger(user.trip_fare) > 0"

/**
 * Two buttons swapped by visibility rather than one guarded by `is_enabled`: the renderer does
 * not evaluate `is_enabled`, so only the active node carries the write actions.
 */
const recordButton = (enabled: boolean) =>
  box({
    orientation: 'horizontal',
    width: matchParent(),
    height: fixed(52),
    background: [solid(enabled ? C.primary : C.disabled)],
    border: { corner_radius: 14 },
    margins: { top: 12 },
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    visibility: expression(
      `@{${canRecord} ? ${enabled ? "'visible'" : "'gone'"} : ${enabled ? "'gone'" : "'visible'"}}`,
    ),
    ...(enabled
      ? {
          actions: [
            {
              log_id: 'trip_insert_record',
              url: 'local-db://op/db.insert',
              payload: {
                collection: 'trips',
                data: {
                  route_id: '@{user.trip_route_id}',
                  route_label: '@{user.trip_route_label}',
                  fare: '@{toInteger(user.trip_fare)}',
                  method: '@{user.trip_method}',
                  trip_date: todayExpr,
                  created_at: stampExpr,
                },
              },
            },
            {
              log_id: 'trip_bump_route_use',
              url: 'local-db://op/db.update',
              payload: {
                collection: 'routes',
                id: '@{user.trip_route_id}',
                data: {
                  use_count: '@{toInteger(user.trip_route_uses) + 1}',
                  last_fare: '@{toInteger(user.trip_fare)}',
                  last_used: lastUsedExpr,
                },
              },
            },
            setVar(
              'bump_trip_route_uses',
              'user.trip_route_uses',
              expression('@{user.trip_route_uses + 1.0}'),
              'number',
            ),
            setVar('save_last_fare', 'user.last_fare', expression('@{user.trip_fare}'), 'number'),
            setVar('save_last_route', 'user.last_route_label', expression('@{user.trip_route_label}')),
            setVar('save_last_method', 'user.last_method', expression('@{user.trip_method}')),
            ...refreshRouteListsActions('trip_post_insert'),
            ...refreshTripsActions('trip_post_insert'),
            setVar('reset_trip_fare_after', 'user.trip_fare', 0, 'number'),
            setVar('trip_saved_status', 'user.trip_status', expression("@{'Saved ' + user.last_route_label}")),
            setVar('open_saved_modal', 'user.show_saved_modal', 'open'),
          ],
        }
      : {}),
    items: [
      icon('check', '#FFFFFF', 18, { right: 8 }),
      txt({ width: wrapContent(), text: 'Record Trip', font_size: 15, font_weight: 'bold', text_color: '#FFFFFF' }),
    ],
  })

const mainTripLayer = box({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [solid(C.page)],
  items: [
    sectionHeader(
      'Record Trip',
      headerPill('Add Route', 'add', C.primary, '#FFFFFF', [
        setVar('clr_new_route_label', 'user.new_route_label', ''),
        setVar('clr_new_route_fare', 'user.new_route_fare', ''),
        setVar('clr_new_route_err', 'user.route_error', ''),
        setVar('clr_new_route_ok', 'user.route_save_ok', false, 'boolean'),
        setVar('open_new_route_modal', 'user.show_route_modal', 'open'),
      ]),
    ),
    new DivGallery({
      orientation: 'vertical',
      width: matchParent(),
      height: weighted(1),
      paddings: { left: 16, right: 16, top: 14, bottom: 18 },
      items: [
        card({
          items: [
            box({
              orientation: 'horizontal',
              width: matchParent(),
              content_alignment_vertical: 'center',
              margins: { bottom: 10 },
              items: [
                txt({
                  text: 'SAVED ROUTES (MOST USED FIRST)',
                  font_size: 10,
                  font_weight: 'bold',
                  letter_spacing: 1,
                  text_color: C.faint,
                  width: weighted(1),
                }),
                txt({
                  text: expression("@{toString(toInteger(user.top_routes_count)) + ' saved'}"),
                  font_size: 11,
                  font_weight: 'bold',
                  text_color: C.primary,
                }),
              ],
            }),
            listBlock('user.route_preview_json', routeRowCard, 8, 'No saved routes yet — tap Add Route above'),
            moreRoutesButton,
          ],
        }),
        card({
          margins: { top: 10 },
          items: [
            txt({ text: 'FARE (KES)', font_size: 10, font_weight: 'bold', letter_spacing: 1, text_color: C.faint }),
            fareChips,
            stepperRow,
          ],
        }),
        card({
          margins: { top: 10 },
          items: [
            txt({
              text: 'PAYMENT METHOD',
              font_size: 10,
              font_weight: 'bold',
              letter_spacing: 1,
              text_color: C.faint,
            }),
            methodRow,
          ],
        }),
        card({
          radius: 14,
          margins: { top: 10 },
          paddings: { left: 14, right: 14, top: 12, bottom: 12 },
          items: [
            box({
              orientation: 'horizontal',
              width: matchParent(),
              content_alignment_vertical: 'center',
              items: [
                icon('receipt', C.primary, 16, { right: 8 }),
                txt({
                  width: weighted(1),
                  text: expression(
                    "@{user.trip_route_label + ' • KES ' + toString(toInteger(user.trip_fare)) + ' • ' + (user.trip_method == 'mpesa' ? 'M-Pesa' : 'Cash')}",
                  ),
                  font_size: 13,
                  font_weight: 'medium',
                  text_color: C.body,
                  max_lines: 2,
                }),
              ],
            }),
          ],
        }),
        recordButton(true),
        recordButton(false),
      ],
    }),
  ],
})

const addRouteModalLayer = box({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [solid('#990F172A')],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{user.show_route_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [setVar('close_route_scrim', 'user.show_route_modal', 'closed')],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [solid(C.surface)],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      // `app://noop` swallows the tap so it doesn't bubble to the scrim's close action.
      actions: [{ log_id: 'route_panel_noop', url: 'app://noop' }],
      items: [
        box({
          orientation: 'horizontal',
          width: matchParent(),
          content_alignment_vertical: 'center',
          margins: { bottom: 14 },
          items: [
            box({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                txt({ text: 'Add Saved Route', font_size: 17, font_weight: 'bold', text_color: C.ink }),
                txt({
                  text: 'Stored in SQLite and ranked by usage',
                  font_size: 12,
                  text_color: C.muted,
                  margins: { top: 2 },
                }),
              ],
            }),
            box({
              width: fixed(30),
              height: fixed(30),
              background: [solid('#F1F5F9')],
              border: { corner_radius: 15 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_route_x', 'user.show_route_modal', 'closed')],
              items: [icon('close', C.body, 16)],
            }),
          ],
        }),
        txt({ text: 'ROUTE NAME', font_size: 10, font_weight: 'bold', text_color: C.muted, margins: { bottom: 6 } }),
        formInput('new_route_label_input', 'user.new_route_label', 'e.g. Westlands -> CBD'),
        txt({
          text: 'DEFAULT FARE (KES, OPTIONAL)',
          font_size: 10,
          font_weight: 'bold',
          text_color: C.muted,
          margins: { top: 12, bottom: 6 },
        }),
        formInput('new_route_fare_input', 'user.new_route_fare', 'e.g. 150', 'number'),
        txt({
          text: expression('@{user.route_error}'),
          font_size: 11,
          text_color: C.danger,
          margins: { top: 8 },
          // `db.upsert` returns `errors_json: "{}"` on success — treat that as "no error".
          visibility: expression(
            "@{user.route_error != '' && user.route_error != '{}' ? 'visible' : 'gone'}",
          ),
        }),
        box({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 16 },
          items: [
            box({
              width: weighted(1),
              height: fixed(42),
              background: [solid('#F1F5F9')],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('cancel_new_route', 'user.show_route_modal', 'closed')],
              items: [
                txt({
                  text: 'Cancel',
                  font_size: 13,
                  font_weight: 'bold',
                  text_color: C.body,
                  width: matchParent(),
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
            box({ width: fixed(10) }),
            box({
              width: weighted(1),
              height: fixed(42),
              background: [solid(C.primary)],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                // DivInput writes into DivKit's controller, not EngineStateBridge. Mirror the
                // typed values into the bridge first, otherwise `db.upsert` resolves to "".
                setVar('sync_new_route_label', 'user.new_route_label', expression('@{user.new_route_label}')),
                setVar('sync_new_route_fare', 'user.new_route_fare', expression('@{user.new_route_fare}')),
                setVar('reset_route_save_ok', 'user.route_save_ok', false, 'boolean'),
                {
                  log_id: 'save_new_route_upsert',
                  url: 'local-db://op/db.upsert',
                  payload: {
                    collection: 'routes',
                    data: {
                      label: '@{user.new_route_label}',
                      use_count: 1,
                      last_fare: '@{toInteger(user.new_route_fare)}',
                      last_used: lastUsedExpr,
                      created_at: stampExpr,
                    },
                    output: {
                      id: 'user.trip_route_id',
                      ok: 'user.route_save_ok',
                      errors_json: 'user.route_error',
                    },
                  },
                },
                setVar(
                  'select_created_route_label',
                  'user.trip_route_label',
                  expression('@{user.route_save_ok ? user.new_route_label : user.trip_route_label}'),
                ),
                setVar(
                  'select_created_route_uses',
                  'user.trip_route_uses',
                  expression('@{user.route_save_ok ? 1.0 : user.trip_route_uses}'),
                  'number',
                ),
                setVar(
                  'select_created_route_fare',
                  'user.trip_fare',
                  expression(
                    "@{user.route_save_ok && user.new_route_fare != '' && toNumber(user.new_route_fare) > 0.0 ? toNumber(user.new_route_fare) : user.trip_fare}",
                  ),
                  'number',
                ),
                setVar(
                  'select_created_route_status',
                  'user.trip_status',
                  expression("@{user.route_save_ok ? 'Route: ' + user.new_route_label : user.trip_status}"),
                ),
                ...refreshRouteListsActions('after_add_route'),
                setVar(
                  'close_after_save_route',
                  'user.show_route_modal',
                  expression("@{user.route_save_ok ? 'closed' : 'open'}"),
                ),
              ],
              items: [
                txt({
                  text: 'Save Route',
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

const savedTripModalLayer = box({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [solid('#990F172A')],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 20, right: 20, top: 20, bottom: 20 },
  visibility: expression("@{user.show_saved_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [setVar('close_saved_scrim', 'user.show_saved_modal', 'closed')],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [solid(C.surface)],
      border: { corner_radius: 20 },
      paddings: { top: 22, bottom: 18, left: 18, right: 18 },
      content_alignment_horizontal: 'center',
      actions: [{ log_id: 'saved_panel_noop', url: 'app://noop' }],
      items: [
        box({
          width: fixed(64),
          height: fixed(64),
          background: [solid(C.tint)],
          border: { corner_radius: 32 },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          items: [icon('check', C.onTint, 34)],
        }),
        txt({
          width: wrapContent(),
          text: 'Trip Recorded',
          font_size: 20,
          font_weight: 'bold',
          text_color: C.ink,
          margins: { top: 14 },
        }),
        txt({
          width: wrapContent(),
          text: expression(
            "@{user.last_route_label + ' • KES ' + toString(toInteger(user.last_fare)) + ' (' + (user.last_method == 'mpesa' ? 'M-Pesa' : 'Cash') + ')'}",
          ),
          font_size: 13,
          font_weight: 'bold',
          text_color: C.onTint,
          margins: { top: 6 },
        }),
        box({
          orientation: 'horizontal',
          width: matchParent(),
          background: [solid(C.surfaceAlt)],
          border: { corner_radius: 12, stroke: { color: C.line, width: 1 } },
          paddings: { left: 12, right: 12, top: 10, bottom: 10 },
          margins: { top: 14 },
          items: [
            box({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                txt({ text: 'Earnings Today', font_size: 10, font_weight: 'bold', text_color: C.faint }),
                txt({
                  text: expression(kes(earnTodayExpr)),
                  font_size: 16,
                  font_weight: 'bold',
                  text_color: C.ink,
                  margins: { top: 2 },
                }),
              ],
            }),
            box({
              width: fixed(1),
              height: fixed(30),
              background: [solid(C.line)],
              margins: { left: 10, right: 10 },
            }),
            box({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                txt({ text: 'Total Trips', font_size: 10, font_weight: 'bold', text_color: C.faint }),
                txt({
                  text: expression(`@{toString(${tripCountExpr})}`),
                  font_size: 16,
                  font_weight: 'bold',
                  text_color: C.ink,
                  margins: { top: 2 },
                }),
              ],
            }),
          ],
        }),
        box({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 16 },
          items: [
            box({
              width: weighted(1),
              height: fixed(44),
              background: [solid(C.tint)],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              margins: { right: 8 },
              actions: [setVar('saved_another_trip', 'user.show_saved_modal', 'closed')],
              items: [
                txt({
                  text: 'Record Another',
                  font_size: 13,
                  font_weight: 'bold',
                  text_color: C.onTint,
                  width: matchParent(),
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
            box({
              width: weighted(1),
              height: fixed(44),
              background: [solid(C.ink)],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                setVar('saved_close_before_nav', 'user.show_saved_modal', 'closed'),
                { log_id: 'saved_goto_earnings', url: 'nav://reset?id=history' },
              ],
              items: [
                txt({
                  text: 'View Earnings',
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

/**
 * Every saved route, searchable. The Trip page only previews the top two, so this is where a
 * rider reaches the rest; a tap picks the route and closes the sheet in one action.
 */
const routesModalLayer = box({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [solid('#990F172A')],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{user.show_routes_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [setVar('close_routes_scrim', 'user.show_routes_modal', 'closed')],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [solid(C.surface)],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      // `app://noop` swallows the tap so it doesn't bubble to the scrim's close action.
      actions: [{ log_id: 'routes_panel_noop', url: 'app://noop' }],
      items: [
        box({
          orientation: 'horizontal',
          width: matchParent(),
          content_alignment_vertical: 'center',
          margins: { bottom: 12 },
          items: [
            box({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                txt({ text: 'Saved Routes', font_size: 17, font_weight: 'bold', text_color: C.ink }),
                txt({
                  text: 'Most used first • tap one to use it',
                  font_size: 12,
                  text_color: C.muted,
                  margins: { top: 2 },
                }),
              ],
            }),
            txt({
              width: wrapContent(),
              text: expression("@{toString(toInteger(user.route_modal_count)) + ' found'}"),
              font_size: 11,
              font_weight: 'bold',
              text_color: C.primary,
              margins: { right: 10 },
            }),
            box({
              width: fixed(30),
              height: fixed(30),
              background: [solid('#F1F5F9')],
              border: { corner_radius: 15 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_routes_x', 'user.show_routes_modal', 'closed')],
              items: [icon('close', C.body, 16)],
            }),
          ],
        }),
        searchInput({
          variable: 'user.route_search',
          placeholder: 'Search saved routes',
          debounceMs: 300,
          on_search: [routesModalQuery('routes_search_typed', '@{user.route_search}')],
          id: 'routes_search_input',
        }),
        box({
          orientation: 'vertical',
          width: matchParent(),
          margins: { top: 12 },
          items: [listBlock('user.route_modal_json', routeRowCard, 8, 'No routes match this search')],
        }),
        box({
          orientation: 'horizontal',
          width: matchParent(),
          height: fixed(42),
          margins: { top: 14 },
          background: [solid(C.surfaceAlt)],
          border: { corner_radius: 10, stroke: { color: C.line, width: 1 } },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          actions: [setVar('close_routes_button', 'user.show_routes_modal', 'closed')],
          items: [
            txt({
              width: matchParent(),
              text: 'Close',
              font_size: 13,
              font_weight: 'bold',
              text_color: C.body,
              text_alignment_horizontal: 'center',
            }),
          ],
        }),
      ],
    }),
  ],
})

export const tripCard = divCard({}, {
  log_id: 'boda_trip_card',
  variables: variables as any,
  states: [
    {
      state_id: 0,
      div: box({
        orientation: 'overlap',
        width: matchParent(),
        height: matchParent(),
        items: [mainTripLayer, addRouteModalLayer, savedTripModalLayer, routesModalLayer],
      }),
    },
  ],
})