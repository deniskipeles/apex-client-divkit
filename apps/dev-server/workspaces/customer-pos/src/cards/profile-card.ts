import {
  ArrayVariable,
  BooleanVariable,
  DivActionSetVariable,
  DivGallery,
  DivImage,
  DivSolidBackground,
  DivText,
  IntegerValue,
  IntegerVariable,
  StringVariable,
  divCard,
  expression,
  matchParent,
  weighted,
  wrapContent,
} from '@divkitframework/jsonbuilder'
import { bottomSheet } from '../../../core/kit/custom.ts'
import { container, formInput, headerBar, icon, refreshProfileAction, setVar } from './shared.ts'
import { scrollPanel } from '../../../core/kit/div.ts'

const MAX_QR_CHUNKS = 8
const qrSlotIndexes = Array.from({ length: MAX_QR_CHUNKS }, (_, i) => i)

const variables = [
  new StringVariable({ name: 'cust.profile_status', value: 'Tap Share QR to hand over your profile' }),
  new StringVariable({ name: 'cust.profile_id', value: 'me' }),
  new StringVariable({ name: 'cust.profile_name', value: 'Amina Wanjiku' }),
  new StringVariable({ name: 'cust.profile_phone', value: '+254 712 345 678' }),
  new StringVariable({ name: 'cust.profile_email', value: 'amina@example.co.ke' }),
  new StringVariable({ name: 'cust.profile_loyalty_id', value: 'APEX-CUST-0421' }),
  new StringVariable({ name: 'cust.profile_city', value: 'Nairobi' }),
  new StringVariable({ name: 'cust.profile_notes', value: 'Digital M-Pesa receipts preferred' }),
  new StringVariable({ name: 'cust.profile_updated_at', value: 'Today' }),

  // Edit profile modal state
  new StringVariable({ name: 'cust.show_profile_modal', value: 'closed' }),
  new StringVariable({ name: 'cust.edit_name', value: '' }),
  new StringVariable({ name: 'cust.edit_phone', value: '' }),
  new StringVariable({ name: 'cust.edit_email', value: '' }),
  new StringVariable({ name: 'cust.edit_loyalty_id', value: '' }),
  new StringVariable({ name: 'cust.edit_city', value: '' }),
  new StringVariable({ name: 'cust.edit_notes', value: '' }),
  new BooleanVariable({ name: 'cust.profile_save_ok', value: false }),
  new StringVariable({ name: 'cust.profile_save_errors', value: '' }),

  // Profile Transfer QR Bottom Sheet state (mirrors kiosk Z-Report 600ms direct swap)
  new StringVariable({ name: 'cust.show_profile_qr_sheet', value: 'closed' }),
  new StringVariable({ name: 'cust.p_payload_json', value: '' }),
  new StringVariable({ name: 'cust.p_checksum', value: '' }),
  new ArrayVariable({ name: 'cust.p_chunks', value: [] }),
  new IntegerVariable({ name: 'cust.p_chunk_count', value: 0 }),
  new IntegerVariable({ name: 'cust.p_qr_index', value: 0 }),
  ...qrSlotIndexes.map((i) => new StringVariable({ name: `cust.p_qr_${i}`, value: '' })),
  new StringVariable({ name: 'cust.p_auto_swap', value: 'on' }),
  new StringVariable({ name: 'cust.p_timer_state', value: 'stopped' }),
  new StringVariable({ name: 'cust.p_qr_status', value: 'IDLE' }),
]

const setIntVar = (logId: string, variable_name: string, value: any) => ({
  log_id: logId,
  typed: new DivActionSetVariable({ variable_name, value: new IntegerValue({ value }) }),
})

const qrTotalExpr = `(toInteger(cust.p_chunk_count) > ${MAX_QR_CHUNKS} ? ${MAX_QR_CHUNKS} : toInteger(cust.p_chunk_count))`
const safeIndexExpr = `(toInteger(cust.p_qr_index) < ${qrTotalExpr} ? toInteger(cust.p_qr_index) : 0)`
const nextQrIndexExpr = `@{${qrTotalExpr} > 0 ? toInteger((${safeIndexExpr} + 1) % ${qrTotalExpr}) : 0}`
const prevQrIndexExpr = `@{${qrTotalExpr} > 0 ? toInteger((${safeIndexExpr} + ${qrTotalExpr} - 1) % ${qrTotalExpr}) : 0}`

export const timers = [
  {
    id: 'p_qr_carousel_timer',
    duration: 0,
    tick_interval: 600,
    tick_actions: [setIntVar('next_p_qr_image', 'cust.p_qr_index', expression(nextQrIndexExpr))],
  },
]

export const variable_triggers = [
  {
    condition: expression(
      `@{cust.show_profile_qr_sheet == 'open' && cust.p_auto_swap == 'on' && ${qrTotalExpr} >= 2 && cust.p_timer_state == 'stopped'}`,
    ),
    mode: 'on_condition' as const,
    actions: [
      { log_id: 'auto_start_p_qr_timer', url: 'div-action://timer?id=p_qr_carousel_timer&action=start' },
      setVar('mark_p_timer_running', 'cust.p_timer_state', 'running'),
    ],
  },
  {
    condition: expression(
      `@{((cust.show_profile_qr_sheet != 'open' || cust.p_auto_swap != 'on' || ${qrTotalExpr} < 2) && cust.p_timer_state == 'running')}`,
    ),
    mode: 'on_condition' as const,
    actions: [
      { log_id: 'auto_stop_p_qr_timer', url: 'div-action://timer?id=p_qr_carousel_timer&action=stop' },
      setVar('mark_p_timer_stopped', 'cust.p_timer_state', 'stopped'),
    ],
  },
]

const activeQrUriExpr =
  "@{cust.p_qr_0 == '' ? '' : " +
  `(${safeIndexExpr} == 0 ? cust.p_qr_0 : ` +
  `(${safeIndexExpr} == 1 ? cust.p_qr_1 : ` +
  `(${safeIndexExpr} == 2 ? cust.p_qr_2 : ` +
  `(${safeIndexExpr} == 3 ? cust.p_qr_3 : ` +
  `(${safeIndexExpr} == 4 ? cust.p_qr_4 : ` +
  `(${safeIndexExpr} == 5 ? cust.p_qr_5 : ` +
  `(${safeIndexExpr} == 6 ? cust.p_qr_6 : cust.p_qr_7)))))))` +
  '}'

const shareProfileActions = [
  ...qrSlotIndexes.map((i) => setVar(`p_clr_qr_${i}`, `cust.p_qr_${i}`, '')),
  setIntVar('p_reset_qr_idx', 'cust.p_qr_index', 0),
  setVar('p_reset_chunks', 'cust.p_chunks', []),
  setIntVar('p_reset_chunk_count', 'cust.p_chunk_count', 0),
  setVar('p_enable_auto_swap', 'cust.p_auto_swap', 'on'),
  {
    log_id: 'p_pack_profile',
    url: 'local-db://op/doc.pack',
    payload: {
      collection: 'customer_profile',
      id: '@{cust.profile_id}',
      chunk_bytes: 360,
      output: {
        payload_json: 'cust.p_payload_json',
        checksum: 'cust.p_checksum',
        chunks_json: 'cust.p_chunks',
        chunk_count: 'cust.p_chunk_count',
      },
    },
  },
  ...qrSlotIndexes.map((i) => ({
    log_id: `p_gen_qr_${i}`,
    url: 'tools://code-generate/generate',
    payload: {
      options: {
        content:
          i === 0
            ? '@{getArrayOptString(cust.p_chunks, 0, cust.p_payload_json)}'
            : `@{getArrayOptString(cust.p_chunks, ${i}, '')}`,
        format: 'qr',
        width: '480',
        height: '480',
        subdir: "@{'profile/' + cust.profile_id}",
        filename: `qr_${i}.png`,
        ...(i === 0 ? { clean_dir: 'true' } : {}),
      },
      output: { uri: `cust.p_qr_${i}`, status: 'cust.p_qr_status' },
    },
  })),
  setVar('p_sheet_open', 'cust.show_profile_qr_sheet', 'open'),
]

const openEditActions = [
  setVar('open_edit_name', 'cust.edit_name', expression('@{cust.profile_name}')),
  setVar('open_edit_phone', 'cust.edit_phone', expression('@{cust.profile_phone}')),
  setVar('open_edit_email', 'cust.edit_email', expression('@{cust.profile_email}')),
  setVar('open_edit_loyalty', 'cust.edit_loyalty_id', expression('@{cust.profile_loyalty_id}')),
  setVar('open_edit_city', 'cust.edit_city', expression('@{cust.profile_city}')),
  setVar('open_edit_notes', 'cust.edit_notes', expression('@{cust.profile_notes}')),
  setVar('open_edit_err', 'cust.profile_save_errors', ''),
  setVar('open_edit_ok', 'cust.profile_save_ok', false, 'boolean'),
  setVar('open_edit_modal', 'cust.show_profile_modal', 'open'),
]

const detailRow = (iconName: string, label: string, valueExpr: any) =>
  container({
    orientation: 'horizontal',
    width: matchParent(),
    content_alignment_vertical: 'center',
    paddings: { top: 10, bottom: 10 },
    items: [
      container({
        width: { type: 'fixed', value: 34 },
        height: { type: 'fixed', value: 34 },
        background: [new DivSolidBackground({ color: '#F1F5F9' })],
        border: { corner_radius: 10 },
        content_alignment_horizontal: 'center',
        content_alignment_vertical: 'center',
        margins: { right: 12 },
        items: [icon(iconName, '#475569', 18)],
      }),
      container({
        orientation: 'vertical',
        width: weighted(1),
        items: [
          new DivText({ text: label, font_size: 10, font_weight: 'bold', text_color: '#94A3B8' }),
          new DivText({ text: valueExpr, font_size: 14, font_weight: 'medium', text_color: '#0F172A', margins: { top: 2 }, max_lines: 3 }),
        ],
      }),
    ],
  })

const mainProfileLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#F8FAFC' })],
  items: [
    headerBar(
      'Customer Profile',
      expression('@{cust.profile_status}'),
      container({
        orientation: 'horizontal',
        width: { type: 'wrap_content' },
        background: [new DivSolidBackground({ color: '#2563EB' })],
        border: { corner_radius: 10 },
        paddings: { left: 12, right: 12, top: 8, bottom: 8 },
        content_alignment_vertical: 'center',
        actions: shareProfileActions,
        items: [
          icon('qr', '#FFFFFF', 16, { right: 6 }),
          new DivText({ text: 'Share QR', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF', width: { type: 'wrap_content' } }),
        ],
      }),
    ),
    new DivGallery({
      orientation: 'vertical',
      width: matchParent(),
      height: weighted(1),
      paddings: { top: 14, bottom: 16, left: 14, right: 14 },
      items: [
        container({
          orientation: 'vertical',
          width: matchParent(),
          background: [new DivSolidBackground({ color: '#FFFFFF' })],
          border: { corner_radius: 16, stroke: { color: '#E2E8F0', width: 1 } },
          paddings: { top: 18, bottom: 16, left: 16, right: 16 },
          items: [
            container({
              orientation: 'horizontal',
              width: matchParent(),
              content_alignment_vertical: 'center',
              margins: { bottom: 14 },
              items: [
                container({
                  width: { type: 'fixed', value: 52 },
                  height: { type: 'fixed', value: 52 },
                  background: [new DivSolidBackground({ color: '#EFF6FF' })],
                  border: { corner_radius: 26 },
                  content_alignment_horizontal: 'center',
                  content_alignment_vertical: 'center',
                  margins: { right: 12 },
                  items: [icon('customer', '#2563EB', 28)],
                }),
                container({
                  orientation: 'vertical',
                  width: weighted(1),
                  items: [
                    new DivText({ text: expression('@{cust.profile_name}'), font_size: 18, font_weight: 'bold', text_color: '#0F172A' }),
                    container({
                      width: { type: 'wrap_content' },
                      margins: { top: 4 },
                      paddings: { left: 8, right: 8, top: 3, bottom: 3 },
                      background: [new DivSolidBackground({ color: '#DCFCE7' })],
                      border: { corner_radius: 6 },
                      items: [
                        new DivText({
                          text: expression('@{cust.profile_loyalty_id}'),
                          font_size: 11,
                          font_weight: 'bold',
                          text_color: '#15803D',
                          width: { type: 'wrap_content' },
                        }),
                      ],
                    }),
                  ],
                }),
              ],
            }),
            container({ width: matchParent(), height: { type: 'fixed', value: 1 }, background: [new DivSolidBackground({ color: '#F1F5F9' })] }),
            detailRow('phone', 'PHONE', expression('@{cust.profile_phone}')),
            detailRow('email', 'EMAIL', expression('@{cust.profile_email}')),
            detailRow('location', 'CITY', expression('@{cust.profile_city}')),
            detailRow('loyalty', 'PREFERENCES / NOTES', expression('@{cust.profile_notes}')),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 14 },
          items: [
            container({
              orientation: 'horizontal',
              width: weighted(1),
              height: { type: 'fixed', value: 46 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 12, stroke: { color: '#CBD5E1', width: 1 } },
              margins: { right: 8 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: openEditActions,
              items: [
                icon('edit', '#0F172A', 16, { right: 6 }),
                new DivText({ text: 'Edit Profile', font_size: 13, font_weight: 'bold', text_color: '#0F172A', width: wrapContent() }),
              ],
            }),
            container({
              orientation: 'horizontal',
              width: weighted(1.2),
              height: { type: 'fixed', value: 46 },
              background: [new DivSolidBackground({ color: '#2563EB' })],
              border: { corner_radius: 12 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: shareProfileActions,
              items: [
                icon('qr', '#FFFFFF', 18, { right: 6 }),
                new DivText({ text: 'Share Profile (QR)', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: wrapContent() }),
              ],
            }),
          ],
        }),
      ],
    }),
  ],
})

const editProfileModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{cust.show_profile_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'edit_profile_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      actions: [{ log_id: 'edit_profile_panel_noop', url: 'app://noop' }],
      items: [
        container({
          orientation: 'horizontal',
          width: matchParent(),
          content_alignment_vertical: 'center',
          margins: { bottom: 12 },
          items: [
            new DivText({ text: 'Edit Profile', font_size: 17, font_weight: 'bold', text_color: '#0F172A', width: weighted(1) }),
            container({
              width: { type: 'fixed', value: 30 },
              height: { type: 'fixed', value: 30 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 15 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_edit_profile_x', 'cust.show_profile_modal', 'closed')],
              items: [icon('close', '#475569', 16)],
            }),
          ],
        }),
        new DivText({ text: 'FULL NAME', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
        formInput('edit_profile_name', 'cust.edit_name', 'Full name'),
        new DivText({ text: 'PHONE', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        formInput('edit_profile_phone', 'cust.edit_phone', '+254 7...', 'phone'),
        new DivText({ text: 'EMAIL', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        formInput('edit_profile_email', 'cust.edit_email', 'email@example.com', 'email'),
        new DivText({ text: 'LOYALTY ID', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        formInput('edit_profile_loyalty', 'cust.edit_loyalty_id', 'APEX-CUST-...'),
        new DivText({ text: 'CITY', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        formInput('edit_profile_city', 'cust.edit_city', 'City'),
        new DivText({ text: 'NOTES', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        formInput('edit_profile_notes', 'cust.edit_notes', 'Preferences or delivery note'),
        new DivText({
          text: expression('@{cust.profile_save_errors}'),
          font_size: 11,
          text_color: '#DC2626',
          margins: { top: 8 },
          visibility: expression("@{cust.profile_save_errors != '' && cust.profile_save_errors != '{}' ? 'visible' : 'gone'}"),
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
              margins: { right: 8 },
              actions: [setVar('cancel_edit_profile', 'cust.show_profile_modal', 'closed')],
              items: [new DivText({ text: 'Cancel', font_size: 13, font_weight: 'bold', text_color: '#475569', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#2563EB' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                setVar('sync_edit_name', 'cust.edit_name', expression('@{cust.edit_name}')),
                setVar('sync_edit_phone', 'cust.edit_phone', expression('@{cust.edit_phone}')),
                setVar('sync_edit_email', 'cust.edit_email', expression('@{cust.edit_email}')),
                setVar('sync_edit_loyalty', 'cust.edit_loyalty_id', expression('@{cust.edit_loyalty_id}')),
                setVar('sync_edit_city', 'cust.edit_city', expression('@{cust.edit_city}')),
                setVar('sync_edit_notes', 'cust.edit_notes', expression('@{cust.edit_notes}')),
                setVar('reset_profile_save_ok', 'cust.profile_save_ok', false, 'boolean'),
                {
                  log_id: 'upsert_customer_profile',
                  url: 'local-db://op/db.upsert',
                  payload: {
                    collection: 'customer_profile',
                    id: '@{cust.profile_id}',
                    data: {
                      full_name: '@{cust.edit_name}',
                      phone: '@{cust.edit_phone}',
                      email: '@{cust.edit_email}',
                      loyalty_id: '@{cust.edit_loyalty_id}',
                      city: '@{cust.edit_city}',
                      notes: '@{cust.edit_notes}',
                      updated_at: "@{format_date(now(), 'dd MMM yyyy HH:mm')}",
                    },
                    output: {
                      id: 'cust.profile_id',
                      ok: 'cust.profile_save_ok',
                      errors_json: 'cust.profile_save_errors',
                    },
                  },
                },
                refreshProfileAction('after_save_profile'),
                setVar(
                  'profile_saved_status',
                  'cust.profile_status',
                  expression("@{cust.profile_save_ok ? 'Profile saved' : cust.profile_status}"),
                ),
                setVar(
                  'close_after_save_profile',
                  'cust.show_profile_modal',
                  expression("@{cust.profile_save_ok ? 'closed' : 'open'}"),
                ),
              ],
              items: [new DivText({ text: 'Save', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
  ],
})

const profileShareBottomSheet = bottomSheet({
  id: 'profile_share_bottom_sheet',
  visible: expression("@{cust.show_profile_qr_sheet == 'open'}") as unknown as string,
  title: 'Share Profile · Transfer QR',
  // Same actions as the sheet's Close button: a typed `set_variable` runs in memory, so Back /
  // scrim / swipe does not round-trip through the router and stops the 600ms swap timer too.
  dismiss: [
    setVar('p_sheet_dismiss_auto_off', 'cust.p_auto_swap', 'off'),
    setVar('close_p_sheet_dismiss', 'cust.show_profile_qr_sheet', 'closed'),
  ],
  body: [
    container({
      orientation: 'vertical',
      width: matchParent(),
      paddings: { bottom: 8 },
      items: [
        container({
          orientation: 'vertical',
          width: matchParent(),
          paddings: { top: 12, bottom: 12, left: 14, right: 14 },
          background: [new DivSolidBackground({ color: '#0F172A' })],
          border: { corner_radius: 14 },
          items: [
            new DivText({
              text: expression('@{cust.profile_name} • @{cust.profile_loyalty_id}'),
              font_size: 16,
              font_weight: 'bold',
              text_color: '#FFFFFF',
              max_lines: 1,
            }),
            new DivText({
              text: expression('@{cust.profile_phone} • @{cust.profile_city}'),
              font_size: 12,
              text_color: '#CBD5E1',
              margins: { top: 3 },
              max_lines: 2,
            }),
            new DivText({
              text: expression(
                `@{${qrTotalExpr} >= 2 ? 'Multi-chunk transfer • 600ms direct swap (' + toString(${qrTotalExpr}) + ' QRs)' : 'Single QR transfer • Static'}`,
              ),
              font_size: 11,
              text_color: '#38BDF8',
              margins: { top: 4 },
              max_lines: 1,
            }),
          ],
        }),
        container({
          orientation: 'vertical',
          width: matchParent(),
          height: { type: 'fixed', value: 280 },
          margins: { top: 12 },
          background: [new DivSolidBackground({ color: '#FFFFFF' })],
          border: {
            corner_radius: 16,
            stroke: { color: expression(`@{${qrTotalExpr} >= 2 ? '#3B82F6' : '#CBD5E1'}`), width: 2 },
          },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          items: [
            new DivImage({
              image_url: expression(activeQrUriExpr),
              width: matchParent(),
              height: matchParent(),
              scale: 'fit',
              preload_required: true,
              visibility: expression("@{cust.p_qr_0 != '' ? 'visible' : 'gone'}"),
            }),
            new DivImage({
              image_url: 'icons://native/qr',
              tint_color: '#64748B',
              width: { type: 'fixed', value: 72 },
              height: { type: 'fixed', value: 72 },
              scale: 'fit',
              visibility: expression("@{cust.p_qr_0 == '' ? 'visible' : 'gone'}"),
            }),
          ],
        }),
        container({
          orientation: 'vertical',
          width: matchParent(),
          margins: { top: 10, bottom: 10 },
          paddings: { left: 4, right: 4 },
          items: [
            new DivText({
              text: expression(
                `@{'QR ' + toString(${safeIndexExpr} + 1) + ' of ' + toString(${qrTotalExpr} > 0 ? ${qrTotalExpr} : 1) + ' • Chunks: ' + toString(toInteger(cust.p_chunk_count))}`,
              ),
              font_size: 13,
              font_weight: 'bold',
              text_color: '#F8FAFC',
              text_alignment_horizontal: 'center',
            }),
            new DivText({
              text: expression("@{'Checksum: ' + cust.p_checksum}"),
              font_size: 11,
              text_color: '#94A3B8',
              margins: { top: 3 },
              max_lines: 2,
              text_alignment_horizontal: 'center',
            }),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 10 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 38 },
              background: [new DivSolidBackground({ color: '#1E293B' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setIntVar('p_qr_prev', 'cust.p_qr_index', expression(prevQrIndexExpr))],
              items: [new DivText({ text: '← Prev', font_size: 12, font_weight: 'bold', text_color: '#F8FAFC', text_alignment_horizontal: 'center' })],
            }),
            container({ width: { type: 'fixed', value: 8 } }),
            container({
              width: weighted(1.2),
              height: { type: 'fixed', value: 38 },
              background: [new DivSolidBackground({ color: expression("@{cust.p_auto_swap == 'on' ? '#F59E0B' : '#2563EB'}") })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                setVar(
                  'p_qr_toggle_auto_swap',
                  'cust.p_auto_swap',
                  expression("@{cust.p_auto_swap == 'on' ? 'off' : 'on'}"),
                ),
              ],
              items: [
                new DivText({
                  text: expression("@{cust.p_auto_swap == 'on' ? 'Pause Swap' : 'Auto 600ms'}"),
                  font_size: 12,
                  font_weight: 'bold',
                  text_color: '#FFFFFF',
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
            container({ width: { type: 'fixed', value: 8 } }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 38 },
              background: [new DivSolidBackground({ color: '#1E293B' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setIntVar('p_qr_next', 'cust.p_qr_index', expression(nextQrIndexExpr))],
              items: [new DivText({ text: 'Next →', font_size: 12, font_weight: 'bold', text_color: '#F8FAFC', text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
        container({
          width: matchParent(),
          height: { type: 'fixed', value: 44 },
          background: [new DivSolidBackground({ color: '#0F172A' })],
          border: { corner_radius: 10 },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          actions: [
            setVar('p_sheet_auto_off', 'cust.p_auto_swap', 'off'),
            setVar('close_p_sheet_btn', 'cust.show_profile_qr_sheet', 'closed'),
          ],
          items: [new DivText({ text: 'Close', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: matchParent(), text_alignment_horizontal: 'center' })],
        }),
      ],
    }),
  ],
})

export const profileCard = divCard({}, {
  log_id: 'cust_profile_card',
  variables,
  timers,
  variable_triggers,
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'overlap',
        width: matchParent(),
        height: matchParent(),
        items: [mainProfileLayer, editProfileModalLayer, profileShareBottomSheet],
      }),
    },
  ],
})