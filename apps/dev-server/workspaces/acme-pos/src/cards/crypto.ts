import { DivContainer } from '@divkitframework/jsonbuilder'
import type { DivNode } from '../../../core/kit/div.ts'

export const cryptoCard: DivNode = new DivContainer({
"variables": [
  {
    "name": "user.crypto_input",
    "type": "string",
    "value": "apex-pos handoff · order 4471"
  },
  {
    "name": "user.crypto_secret",
    "type": "string",
    "value": "pos-terminal-1-shared-secret"
  },
  {
    "name": "user.crypto_status",
    "type": "string",
    "value": "IDLE"
  },
  {
    "name": "user.crypto_alg",
    "type": "string",
    "value": "SHA-256"
  },
  {
    "name": "user.crypto_hash",
    "type": "string",
    "value": ""
  },
  {
    "name": "user.crypto_mac",
    "type": "string",
    "value": ""
  },
  {
    "name": "user.crypto_key",
    "type": "string",
    "value": ""
  },
  {
    "name": "user.crypto_public_key",
    "type": "string",
    "value": ""
  },
  {
    "name": "user.crypto_ciphertext",
    "type": "string",
    "value": ""
  },
  {
    "name": "user.crypto_plaintext",
    "type": "string",
    "value": ""
  },
  {
    "name": "user.crypto_iv",
    "type": "string",
    "value": ""
  },
  {
    "name": "user.crypto_signature",
    "type": "string",
    "value": ""
  },
  {
    "name": "user.crypto_valid",
    "type": "string",
    "value": ""
  },
  {
    "name": "user.crypto_bits",
    "type": "string",
    "value": ""
  },
  {
    "name": "user.crypto_uuid",
    "type": "string",
    "value": ""
  },
  {
    "name": "user.crypto_length",
    "type": "string",
    "value": "0"
  }
],
"orientation": "vertical",
"background": [{"type": "solid", "color": "#1E293B"}],
"corner_radius": 14,
"paddings": {
  "left": 16,
  "right": 16,
  "top": 16,
  "bottom": 16
},
"border": {
  "corner_radius": 14,
  "stroke": {
    "color": "#334155",
    "width": 1
  }
},
"items": [
  {
    "type": "container",
    "orientation": "vertical",
    "item_spacing": 2,
    "items": [
      {
        "type": "text",
        "text": "Web Crypto",
        "font_size": 18,
        "text_color": "#F8FAFC",
        "font_weight": "bold"
      },
      {
        "type": "text",
        "text": "Stateless primitives · nothing stored, nothing opinionated",
        "font_size": 11,
        "text_color": "#CBD5E1"
      }
    ]
  },
  {
    "type": "text",
    "text": "@{user.crypto_status}",
    "font_size": 11,
    "text_color": "#F8FAFC",
    "font_weight": "bold"
  },
  {
    "type": "container",
    "orientation": "vertical",
    "item_spacing": 2,
    "background": [{"type": "solid", "color": "#334155"}],
    "corner_radius": 10,
    "paddings": {
      "left": 12,
      "right": 12,
      "top": 10,
      "bottom": 10
    },
    "items": [
      {
        "type": "text",
        "text": "Input",
        "font_size": 10,
        "text_color": "#CBD5E1",
        "font_weight": "bold"
      },
      {
        "type": "text",
        "text": "@{user.crypto_input}",
        "font_size": 11,
        "text_color": "#F8FAFC",
        "font_family": "monospace",
        "max_lines": 3
      }
    ]
  },
  {
    "type": "container",
    "orientation": "vertical",
    "item_spacing": 2,
    "background": [{"type": "solid", "color": "#334155"}],
    "corner_radius": 10,
    "paddings": {
      "left": 12,
      "right": 12,
      "top": 10,
      "bottom": 10
    },
    "items": [
      {
        "type": "text",
        "text": "Secret",
        "font_size": 10,
        "text_color": "#CBD5E1",
        "font_weight": "bold"
      },
      {
        "type": "text",
        "text": "@{user.crypto_secret}",
        "font_size": 11,
        "text_color": "#F8FAFC",
        "font_family": "monospace",
        "max_lines": 3
      }
    ]
  },
  {
    "type": "container",
    "orientation": "horizontal",
    "item_spacing": 8,
    "items": [
      {
        "type": "button",
        "text": "SHA-256",
        "icon": "lock",
        "background_color": "#7C3AED",
        "text_color": "#FFFFFF",
        "corner_radius": 12,
        "font_size": 13,
        "font_weight": "bold",
        "weight": 1,
        "action": {
          "log_id": "exec_tool_crypto_digest",
          "url": "tools://crypto/digest",
          "payload": {
            "alg": "SHA-256",
            "data": "@{user.crypto_input}",
            "encoding": "utf8",
            "output_encoding": "hex",
            "output": {
              "status": "user.crypto_status",
              "alg": "user.crypto_alg",
              "hash": "user.crypto_hash",
              "bytes": "user.crypto_bytes"
            }
          }
        },
        "id": "tool_crypto_digest"
      },
      {
        "type": "button",
        "text": "HMAC",
        "icon": "shield",
        "background_color": "#6D28D9",
        "text_color": "#FFFFFF",
        "corner_radius": 12,
        "font_size": 13,
        "font_weight": "bold",
        "weight": 1,
        "action": {
          "log_id": "exec_tool_crypto_hmac",
          "url": "tools://crypto/hmac",
          "payload": {
            "hash": "SHA-256",
            "key": "@{user.crypto_secret}",
            "key_encoding": "utf8",
            "data": "@{user.crypto_input}",
            "encoding": "utf8",
            "output_encoding": "hex",
            "output": {
              "status": "user.crypto_status",
              "mac": "user.crypto_mac",
              "bytes": "user.crypto_bytes"
            }
          }
        },
        "id": "tool_crypto_hmac"
      }
    ]
  },
  {
    "type": "container",
    "orientation": "horizontal",
    "item_spacing": 8,
    "items": [
      {
        "type": "button",
        "text": "Derive key",
        "icon": "lock",
        "background_color": "#5B21B6",
        "text_color": "#FFFFFF",
        "corner_radius": 12,
        "font_size": 13,
        "font_weight": "bold",
        "weight": 1,
        "action": {
          "log_id": "exec_tool_crypto_hkdf",
          "url": "tools://crypto/hkdf",
          "payload": {
            "hash": "SHA-256",
            "ikm": "@{user.crypto_secret}",
            "encoding": "utf8",
            "salt": "apex-pos",
            "info": "aes-gcm",
            "length": "32",
            "output_encoding": "base64",
            "output": {
              "status": "user.crypto_status",
              "key": "user.crypto_key",
              "length": "user.crypto_length"
            }
          }
        },
        "id": "tool_crypto_hkdf"
      },
      {
        "type": "button",
        "text": "Encrypt",
        "icon": "e2ee",
        "background_color": "#6D28D9",
        "text_color": "#FFFFFF",
        "corner_radius": 12,
        "font_size": 13,
        "font_weight": "bold",
        "weight": 1,
        "action": {
          "log_id": "exec_tool_crypto_encrypt",
          "url": "tools://crypto/encrypt",
          "payload": {
            "alg": "AES-GCM",
            "key": "@{user.crypto_key}",
            "key_encoding": "base64",
            "data": "@{user.crypto_input}",
            "encoding": "utf8",
            "output_encoding": "base64",
            "output": {
              "status": "user.crypto_status",
              "ciphertext": "user.crypto_ciphertext",
              "iv": "user.crypto_iv",
              "bytes": "user.crypto_bytes"
            }
          }
        },
        "id": "tool_crypto_encrypt"
      }
    ]
  },
  {
    "type": "container",
    "orientation": "horizontal",
    "item_spacing": 8,
    "items": [
      {
        "type": "button",
        "text": "Decrypt",
        "icon": "shield",
        "background_color": "#5B21B6",
        "text_color": "#FFFFFF",
        "corner_radius": 12,
        "font_size": 13,
        "font_weight": "bold",
        "weight": 1,
        "action": {
          "log_id": "exec_tool_crypto_decrypt",
          "url": "tools://crypto/decrypt",
          "payload": {
            "alg": "AES-GCM",
            "key": "@{user.crypto_key}",
            "key_encoding": "base64",
            "iv": "@{user.crypto_iv}",
            "iv_encoding": "base64",
            "data": "@{user.crypto_ciphertext}",
            "encoding": "base64",
            "output_encoding": "utf8",
            "output": {
              "status": "user.crypto_status",
              "plaintext": "user.crypto_plaintext",
              "bytes": "user.crypto_bytes"
            }
          }
        },
        "id": "tool_crypto_decrypt"
      },
      {
        "type": "button",
        "text": "Sign",
        "icon": "verified",
        "background_color": "#4C1D95",
        "text_color": "#FFFFFF",
        "corner_radius": 12,
        "font_size": 13,
        "font_weight": "bold",
        "weight": 1,
        "action": {
          "log_id": "exec_tool_crypto_sign",
          "url": "tools://crypto/sign",
          "payload": {
            "alg": "HMAC",
            "hash": "SHA-256",
            "key": "@{user.crypto_key}",
            "key_encoding": "base64",
            "data": "@{user.crypto_input}",
            "encoding": "utf8",
            "output_encoding": "base64",
            "output": {
              "status": "user.crypto_status",
              "signature": "user.crypto_signature",
              "bytes": "user.crypto_bytes"
            }
          }
        },
        "id": "tool_crypto_sign"
      }
    ]
  },
  {
    "type": "container",
    "orientation": "horizontal",
    "item_spacing": 8,
    "items": [
      {
        "type": "button",
        "text": "Verify",
        "icon": "verified",
        "background_color": "#4C1D95",
        "text_color": "#FFFFFF",
        "corner_radius": 12,
        "font_size": 13,
        "font_weight": "bold",
        "weight": 1,
        "action": {
          "log_id": "exec_tool_crypto_verify",
          "url": "tools://crypto/verify",
          "payload": {
            "alg": "HMAC",
            "hash": "SHA-256",
            "key": "@{user.crypto_key}",
            "key_encoding": "base64",
            "data": "@{user.crypto_input}",
            "encoding": "utf8",
            "signature": "@{user.crypto_signature}",
            "signature_encoding": "base64",
            "output": {
              "status": "user.crypto_status",
              "valid": "user.crypto_valid"
            }
          }
        },
        "id": "tool_crypto_verify"
      },
      {
        "type": "button",
        "text": "New UUID",
        "icon": "refresh",
        "background_color": "#334155",
        "text_color": "#FFFFFF",
        "corner_radius": 12,
        "font_size": 13,
        "font_weight": "bold",
        "weight": 1,
        "action": {
          "log_id": "exec_tool_crypto_uuid",
          "url": "tools://crypto/random_uuid",
          "payload": {
            "length": "16",
            "output": {
              "status": "user.crypto_status",
              "uuid": "user.crypto_uuid"
            }
          }
        },
        "id": "tool_crypto_uuid"
      }
    ]
  },
  {
    "type": "container",
    "orientation": "vertical",
    "item_spacing": 2,
    "background": [{"type": "solid", "color": "#334155"}],
    "corner_radius": 10,
    "paddings": {
      "left": 12,
      "right": 12,
      "top": 10,
      "bottom": 10
    },
    "items": [
      {
        "type": "text",
        "text": "SHA-256",
        "font_size": 10,
        "text_color": "#CBD5E1",
        "font_weight": "bold"
      },
      {
        "type": "text",
        "text": "@{(user.crypto_hash == '') ? ('—') : (user.crypto_hash)}",
        "font_size": 11,
        "text_color": "#F8FAFC",
        "font_family": "monospace",
        "max_lines": 3
      }
    ]
  },
  {
    "type": "container",
    "orientation": "vertical",
    "item_spacing": 2,
    "background": [{"type": "solid", "color": "#334155"}],
    "corner_radius": 10,
    "paddings": {
      "left": 12,
      "right": 12,
      "top": 10,
      "bottom": 10
    },
    "items": [
      {
        "type": "text",
        "text": "HMAC-SHA256",
        "font_size": 10,
        "text_color": "#CBD5E1",
        "font_weight": "bold"
      },
      {
        "type": "text",
        "text": "@{(user.crypto_mac == '') ? ('—') : (user.crypto_mac)}",
        "font_size": 11,
        "text_color": "#F8FAFC",
        "font_family": "monospace",
        "max_lines": 3
      }
    ]
  },
  {
    "type": "container",
    "orientation": "vertical",
    "item_spacing": 2,
    "background": [{"type": "solid", "color": "#334155"}],
    "corner_radius": 10,
    "paddings": {
      "left": 12,
      "right": 12,
      "top": 10,
      "bottom": 10
    },
    "items": [
      {
        "type": "text",
        "text": "Derived key (HKDF · base64)",
        "font_size": 10,
        "text_color": "#CBD5E1",
        "font_weight": "bold"
      },
      {
        "type": "text",
        "text": "@{(user.crypto_key == '') ? ('—') : (user.crypto_key)}",
        "font_size": 11,
        "text_color": "#F8FAFC",
        "font_family": "monospace",
        "max_lines": 3
      }
    ]
  },
  {
    "type": "container",
    "orientation": "vertical",
    "item_spacing": 2,
    "background": [{"type": "solid", "color": "#334155"}],
    "corner_radius": 10,
    "paddings": {
      "left": 12,
      "right": 12,
      "top": 10,
      "bottom": 10
    },
    "items": [
      {
        "type": "text",
        "text": "Ciphertext (AES-256-GCM)",
        "font_size": 10,
        "text_color": "#CBD5E1",
        "font_weight": "bold"
      },
      {
        "type": "text",
        "text": "@{(user.crypto_ciphertext == '') ? ('—') : (user.crypto_ciphertext)}",
        "font_size": 11,
        "text_color": "#F8FAFC",
        "font_family": "monospace",
        "max_lines": 3
      }
    ]
  },
  {
    "type": "container",
    "orientation": "vertical",
    "item_spacing": 2,
    "background": [{"type": "solid", "color": "#334155"}],
    "corner_radius": 10,
    "paddings": {
      "left": 12,
      "right": 12,
      "top": 10,
      "bottom": 10
    },
    "items": [
      {
        "type": "text",
        "text": "Decrypted plaintext",
        "font_size": 10,
        "text_color": "#CBD5E1",
        "font_weight": "bold"
      },
      {
        "type": "text",
        "text": "@{(user.crypto_plaintext == '') ? ('—') : (user.crypto_plaintext)}",
        "font_size": 11,
        "text_color": "#F8FAFC",
        "font_family": "monospace",
        "max_lines": 3
      }
    ]
  },
  {
    "type": "container",
    "orientation": "vertical",
    "item_spacing": 2,
    "background": [{"type": "solid", "color": "#334155"}],
    "corner_radius": 10,
    "paddings": {
      "left": 12,
      "right": 12,
      "top": 10,
      "bottom": 10
    },
    "items": [
      {
        "type": "text",
        "text": "Signature",
        "font_size": 10,
        "text_color": "#CBD5E1",
        "font_weight": "bold"
      },
      {
        "type": "text",
        "text": "@{(user.crypto_signature == '') ? ('—') : (user.crypto_signature)}",
        "font_size": 11,
        "text_color": "#F8FAFC",
        "font_family": "monospace",
        "max_lines": 3
      }
    ]
  },
  {
    "type": "container",
    "orientation": "vertical",
    "item_spacing": 2,
    "background": [{"type": "solid", "color": "#334155"}],
    "corner_radius": 10,
    "paddings": {
      "left": 12,
      "right": 12,
      "top": 10,
      "bottom": 10
    },
    "items": [
      {
        "type": "text",
        "text": "Verify",
        "font_size": 10,
        "text_color": "#CBD5E1",
        "font_weight": "bold"
      },
      {
        "type": "text",
        "text": "@{(user.crypto_valid == '') ? ('—') : (user.crypto_valid)}",
        "font_size": 11,
        "text_color": "#F8FAFC",
        "font_family": "monospace",
        "max_lines": 3
      }
    ]
  },
  {
    "type": "container",
    "orientation": "vertical",
    "item_spacing": 2,
    "background": [{"type": "solid", "color": "#334155"}],
    "corner_radius": 10,
    "paddings": {
      "left": 12,
      "right": 12,
      "top": 10,
      "bottom": 10
    },
    "items": [
      {
        "type": "text",
        "text": "UUID",
        "font_size": 10,
        "text_color": "#CBD5E1",
        "font_weight": "bold"
      },
      {
        "type": "text",
        "text": "@{(user.crypto_uuid == '') ? ('—') : (user.crypto_uuid)}",
        "font_size": 11,
        "text_color": "#F8FAFC",
        "font_family": "monospace",
        "max_lines": 3
      }
    ]
  },
  {
    "type": "text",
    "text": "Chain the primitives: Derive key → Encrypt → Decrypt, or Sign → Verify. Every step is a pure function, so the protocol lives in the card, not the engine.",
    "font_size": 11,
    "text_color": "#64748B",
    "font_family": "monospace",
    "max_lines": 3
  }
]
} as any)
