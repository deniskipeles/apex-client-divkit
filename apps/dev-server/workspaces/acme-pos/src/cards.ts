import type { DivNode } from '../../core/kit/div.ts'
import { localDbCard } from './cards/localDb.ts'
import { scannerCard } from './cards/scanner.ts'
import { codeGenerateCard } from './cards/codeGenerate.ts'
import { codecCard } from './cards/codec.ts'
import { cameraCard } from './cards/camera.ts'
import { mobilenetCard } from './cards/mobilenet.ts'
import { u2netCard } from './cards/u2net.ts'
import { imageManipulationCard } from './cards/imageManipulation.ts'
import { embeddingCard } from './cards/embedding.ts'
import { cryptoCard } from './cards/crypto.ts'
import { biometricsCard } from './cards/biometrics.ts'
import { hapticsCard } from './cards/haptics.ts'
import { beeperCard } from './cards/beeper.ts'
import { clipboardPushCard } from './cards/clipboardPush.ts'
import { offlineCacheCard } from './cards/offlineCache.ts'
import { realtimeWsCard } from './cards/realtimeWs.ts'
import { netCard } from './cards/net.ts'
import { printCard } from './cards/print.ts'
import { screenCard } from './cards/screen.ts'
import { filesCard } from './cards/files.ts'
import { nativeIconsCard } from './cards/nativeIcons.ts'
import { catalogListCard } from './cards/catalogList.ts'
import { hourlyChartCard } from './cards/hourlyChart.ts'
import { sduiChartCard } from './cards/sduiChart.ts'
import { sheetShowcaseCard } from './cards/sheetShowcase.ts'

export const cards: Record<string, DivNode> = {
  "local_db": localDbCard,
  "scanner": scannerCard,
  "code_generate": codeGenerateCard,
  "codec": codecCard,
  "camera": cameraCard,
  "mobilenet": mobilenetCard,
  "u2net": u2netCard,
  "image_manipulation": imageManipulationCard,
  "embedding": embeddingCard,
  "crypto": cryptoCard,
  "biometrics": biometricsCard,
  "haptics": hapticsCard,
  "beeper": beeperCard,
  "clipboard_push": clipboardPushCard,
  "offline_cache": offlineCacheCard,
  "realtime_ws": realtimeWsCard,
  "net": netCard,
  "print": printCard,
  "screen": screenCard,
  "files": filesCard,
  "native_icons": nativeIconsCard,
  "catalog_list": catalogListCard,
  "hourly_chart": hourlyChartCard,
  "sdui_chart": sduiChartCard,
  "sheet_showcase": sheetShowcaseCard,
}
