import { DivContainer, DivText } from '@divkitframework/jsonbuilder'
import type { DivNode } from '../../../core/kit/div.ts'

export const biometricsCard: DivNode = new DivContainer({
  "orientation": "vertical",
  "background": [{"type": "solid", "color": "#0D0D0D"}],
  "corner_radius": 14,
  "item_spacing": 12,
  "paddings": {
    "left": 14,
    "right": 14,
    "top": 12,
    "bottom": 12,
  },
  "border": {
    "corner_radius": 14,
    "stroke": {
      "color": "#B91C1C",
      "width": 2,
    },
  },
  "items": [
    new DivContainer({
      "background": [{"type": "solid", "color": "#1A0A0A"}],
      "corner_radius": 10,
      "paddings": {
        "left": 12,
        "right": 12,
        "top": 10,
        "bottom": 10,
      },
      "border": {
        "corner_radius": 10,
        "stroke": {
          "color": "#B91C1C",
          "width": 1,
        },
      },
      "item_spacing": 6,
      "items": [
        new DivText({
          "text": "🛡️ SUPERVISOR CREDENTIAL GATE",
          "font_size": 14,
          "font_weight": "bold",
          "text_color": "#B91C1C",
        } as any),
        new DivText({
          "text": "tools://biometrics • auth.biometrics@1",
          "font_size": 10,
          "text_color": "#F87171",
          "font_family": "monospace",
        } as any),
        new DivText({
          "text": "Void, refund, and discount operations require supervisor fingerprint or PIN. This terminal is locked until authorized.",
          "font_size": 11,
          "text_color": "#FCA5A5",
          "margins": {
            "top": 4,
          },
        } as any),
      ],
    } as any),
    new DivContainer({
      "background": [{"type": "solid", "color": "#1A0A0A"}],
      "corner_radius": 10,
      "paddings": {
        "left": 12,
        "right": 12,
        "top": 12,
        "bottom": 12,
      },
      "border": {
        "corner_radius": 10,
        "stroke": {
          "color": "#7F1D1D",
          "width": 1,
        },
      },
      "item_spacing": 6,
      "items": [
        new DivText({
          "text": "CURRENT AUTH STATE",
          "font_size": 10,
          "font_weight": "bold",
          "text_color": "#4B5563",
          "font_family": "monospace",
        } as any),
        new DivText({
          "text": "@{user.supervisor_authenticated}",
          "font_size": 22,
          "font_weight": "bold",
          "text_color": "#34D399",
          "font_family": "monospace",
          "alignment_horizontal": "center",
        } as any),
        new DivText({
          "text": "Role: @{user.supervisor_role}  •  Method: @{user.supervisor_auth_method}",
          "font_size": 11,
          "text_color": "#6EE7B7",
          "font_family": "monospace",
          "alignment_horizontal": "center",
        } as any),
      ],
    } as any),
    new DivText({
      "text": "SUPERVISOR ACTIONS",
      "font_size": 10,
      "font_weight": "bold",
      "text_color": "#4B5563",
      "font_family": "monospace",
    } as any),
    {
      "type": "button",
      "id": "tool_biometrics_authenticate",
      "text": "Authenticate Supervisor (Biometric / PIN)",
      "subtitle": "Triggers real OS device-credential prompt — denies when unverified",
      "icon": "fingerprint",
      "background_color": "#991B1B",
      "text_color": "#FFFFFF",
      "corner_radius": 10,
      "action": {
        "log_id": "exec_tool_biometrics_authenticate",
        "url": "tools://biometrics/authenticate",
        "payload": {
          "operation": "authenticate",
          "options": {
            "required_role": "SUPERVISOR",
          },
          "output": {
            "authenticated": "user.supervisor_authenticated",
            "role": "user.supervisor_role",
            "method": "user.supervisor_auth_method",
          },
        },
      },
    },
    {
      "type": "button",
      "id": "tool_biometrics_authorize_void",
      "text": "Authorize Void / Refund",
      "subtitle": "Requires supervisor credential for void or refund operations",
      "icon": "lock",
      "background_color": "#7C3AED",
      "text_color": "#FFFFFF",
      "corner_radius": 10,
      "action": {
        "log_id": "exec_tool_biometrics_authorize_void",
        "url": "tools://biometrics/authenticate",
        "payload": {
          "operation": "authenticate",
          "options": {
            "required_role": "SUPERVISOR",
            "reason": "Authorize void/refund",
          },
          "output": {
            "authenticated": "user.supervisor_authenticated",
            "role": "user.supervisor_role",
            "method": "user.supervisor_auth_method",
          },
        },
      },
    },
    {
      "type": "button",
      "id": "tool_biometrics_lock",
      "text": "Lock Terminal",
      "subtitle": "Clears supervisor session — requires re-auth for protected operations",
      "icon": "lock",
      "background_color": "#374151",
      "text_color": "#D1D5DB",
      "corner_radius": 10,
      "actions": [
        {
          "log_id": "lock_supervisor_session",
          "type": "set_variable",
          "variable_name": "user.supervisor_authenticated",
          "value": { "type": "boolean", "value": false },
        },
        {
          "log_id": "lock_supervisor_role",
          "type": "set_variable",
          "variable_name": "user.supervisor_role",
          "value": { "type": "string", "value": "" },
        },
      ],
    },
  ],
} as any)
