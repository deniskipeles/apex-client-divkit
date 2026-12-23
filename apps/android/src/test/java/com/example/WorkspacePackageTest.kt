package com.example

import engine.workspace.ClasspathSource
import engine.workspace.DevWorkspaceImport
import engine.workspace.MapSource
import engine.workspace.WorkspaceBundleCodec
import engine.workspace.WorkspaceCipher
import engine.workspace.WorkspaceFormatException
import engine.workspace.WorkspaceRepository
import engine.workspace.QrTarget
import engine.workspace.WorkspaceQrResolver
import engine.workspace.WorkspaceShareLink
import engine.workspace.WorkspaceVersion
import engine.workspace.workspaceVersionLabel
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/**
 * The workspace package is the shipping unit: a folder of JSON in dev, one encrypted binary in
 * production. These tests pin the format, the cipher and the dev import/unload path.
 */
class WorkspacePackageTest {

    private val key = WorkspaceCipher.keyFrom("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")

    private fun tempDir(): File = File.createTempFile("workspace", "test").let {
        it.delete()
        it.mkdirs()
        it
    }

    @Test
    fun cipher_roundTripsAndRejectsWrongKey() {
        val plain = """{"manifest":{"id":"acme_pos"}}""".toByteArray()
        val blob = WorkspaceCipher.encrypt(plain, key)

        assertTrue(WorkspaceCipher.isEncrypted(blob))
        assertTrue(String(WorkspaceCipher.decrypt(blob, key)) == String(plain))

        val wrong = WorkspaceCipher.keyFrom("another-key-entirely")
        try {
            WorkspaceCipher.decrypt(blob, wrong)
            fail("a wrong key must not decrypt the bundle")
        } catch (expected: Exception) {
            assertTrue(expected is javax.crypto.AEADBadTagException || expected is java.security.GeneralSecurityException)
        }
    }

    @Test
    fun cipher_rejectsTamperedCiphertextAndPlaintext() {
        val blob = WorkspaceCipher.encrypt("{}".toByteArray(), key)
        val tampered = blob.copyOf().also { it[it.size - 1] = (it[it.size - 1] + 1).toByte() }
        try {
            WorkspaceCipher.decrypt(tampered, key)
            fail("tampering must fail the GCM tag")
        } catch (expected: Exception) {
            assertTrue(true)
        }
        try {
            WorkspaceCipher.decrypt("{\"plain\":true}".toByteArray(), key)
            fail("plaintext must never be accepted as a bundle")
        } catch (expected: IllegalArgumentException) {
            assertTrue(expected.message!!.contains("not an encrypted"))
        }
    }

    @Test
    fun bundledWorkspaces_loadWithCardsCollectionsAndHub() {
        val report = WorkspaceRepository.loadAll()

        assertTrue("packaged workspaces must load: ${report.failures}", report.failures.isEmpty())
        val ids = report.bundles.map { it.id }.sorted()
        assertEquals(
            listOf("acme_pos", "chama_ledger", "client_1_pos", "customer_pos", "kinyozi_management", "motorbike", "owner_pos"),
            ids,
        )
        report.bundles.forEach { bundle ->
            assertTrue("${bundle.id} needs a hub", bundle.hub.isNotEmpty())
            assertTrue("${bundle.id} needs cards", bundle.cards.isNotEmpty())
            assertTrue("${bundle.id} needs collections", bundle.collections.isNotEmpty())
            assertTrue("${bundle.id} needs a catalog", bundle.catalog != null)
            assertNotNull("${bundle.id} needs variables", bundle.variables)
        }
    }

    @Test
    fun manifestWithoutIdIsRejected() {
        val source = MapSource(
            mapOf(
                "demo/broken/workspace.json" to """{"title":"No id"}""",
                "demo/broken/card.json" to """{"card":{}}"""
            )
        )
        try {
            WorkspaceBundleCodec.fromDirectory(source, "demo/broken")
            fail("a manifest without id must fail")
        } catch (expected: WorkspaceFormatException) {
            assertTrue(expected.message!!.contains("id"))
        }
    }

    @Test
    fun encodedBundleDecodesBackToTheSameWorkspace() {
        val bundle = WorkspaceRepository.load("acme_pos")
        val roundTripped = WorkspaceBundleCodec.decode(WorkspaceBundleCodec.encode(bundle))

        assertEquals(bundle.id, roundTripped.id)
        assertEquals(bundle.cardNames, roundTripped.cardNames)
        assertEquals(bundle.collections.size, roundTripped.collections.size)
        assertEquals(bundle.title, roundTripped.title)
    }

    @Test
    fun devImport_addsACardToTheSelectedWorkspace() {
        val filesDir = tempDir()
        val card = """{"type":"container","items":[{"type":"text","text":"Imported"}]}"""

        val outcome = DevWorkspaceImport.importCard("acme_pos", "imported_card", card, filesDir)

        assertTrue(outcome.message, outcome.ok)
        val imported = WorkspaceRepository.importedBundle("acme_pos", filesDir)
        assertNotNull(imported)
        assertTrue(imported!!.cardNames.contains("imported_card"))
        assertTrue(imported.card("imported_card")!!.toString().contains("Imported"))
    }

    @Test
    fun devImport_rejectsNonDivKitDocuments() {
        val filesDir = tempDir()
        val outcome = DevWorkspaceImport.importCard("acme_pos", "bad", """{"hello":"world"}""", filesDir)
        assertTrue(!outcome.ok)
        assertTrue(outcome.message.contains("DivKit"))
    }

    @Test
    fun devImport_collectionSchemaLandsInTheWorkspace() {
        val filesDir = tempDir()
        val schema = """
            {"schema":{"collections":[{"id":91,"name":"audit_log","schema":{"fields":{"note":{"type":"string"}}}}]}}
        """.trimIndent()

        val outcome = DevWorkspaceImport.importCollection("acme_pos", schema, filesDir)

        assertTrue(outcome.message, outcome.ok)
        val imported = WorkspaceRepository.importedBundle("acme_pos", filesDir)!!
        assertTrue(imported.collections.any { it.toString().contains("audit_log") })
    }

    @Test
    fun devImport_iconPackUnpacksPngBytes() {
        val filesDir = tempDir()
        val png = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
        val zip = ByteArrayOutputStream().also { out ->
            ZipOutputStream(out).use { zos ->
                zos.putNextEntry(ZipEntry("icons.json"))
                zos.write("""{"brand_mark":"brand_mark.png"}""".toByteArray())
                zos.closeEntry()
                zos.putNextEntry(ZipEntry("brand_mark.png"))
                zos.write(png)
                zos.closeEntry()
            }
        }.toByteArray()

        val outcome = DevWorkspaceImport.importIconPack("acme_pos", zip, filesDir)

        assertTrue(outcome.message, outcome.ok)
        val imported = WorkspaceRepository.importedBundle("acme_pos", filesDir)!!
        assertTrue(imported.icons.containsKey("brand_mark"))
    }

    @Test
    fun unload_dropsTheImportedCopy() {
        val filesDir = tempDir()
        DevWorkspaceImport.importCard(
            "acme_pos",
            "temp_card",
            """{"type":"text","text":"x"}""",
            filesDir
        )
        assertNotNull(WorkspaceRepository.importedBundle("acme_pos", filesDir))

        val outcome = DevWorkspaceImport.unload("acme_pos", filesDir)

        assertTrue(outcome.message, outcome.ok)
        assertNull(WorkspaceRepository.importedBundle("acme_pos", filesDir))
        assertTrue(WorkspaceRepository.importedIds(filesDir).isEmpty())
    }

    @Test
    fun packagedWorkspacesCarrySeedRowsSoNoKotlinSeedIsNeeded() {
        val inventory = WorkspaceRepository.load("acme_pos").collections
            .first { it.toString().contains("\"inventory\"") }
        val seed = inventory["seed"]
        assertNotNull("inventory must ship seed rows", seed)
        assertTrue(seed.toString().contains("ACM-101"))
    }

    @Test
    fun packagedCollectionsCarryIdsAndFieldUids() {
        WorkspaceRepository.index(ClasspathSource()).forEach { id ->
            WorkspaceRepository.load(id).collections.forEach { collection ->
                val name = collection["name"]?.toString() ?: "<unnamed>"
                assertNotNull("$id/$name must carry a collection id", collection["id"])
                val fields = collection["schema"]?.jsonObject?.get("fields")?.jsonObject
                assertNotNull("$id/$name must declare schema.fields", fields)
                fields!!.forEach { (field, spec) ->
                    assertNotNull("$id/$name.$field must carry a field uid", spec.jsonObject["uid"])
                }
                val canonical = collection["schema"]?.jsonObject?.get("canonical")?.jsonObject
                if (canonical != null) {
                    assertNotNull("$id/$name canonical view must list its fields", canonical["fields"])
                }
            }
        }
    }

    @Test
    fun indexListsEveryPackagedWorkspace() {
        val ids = WorkspaceRepository.index(ClasspathSource())
        assertEquals(
            listOf("acme_pos", "chama_ledger", "client_1_pos", "customer_pos", "kinyozi_management", "motorbike", "owner_pos"),
            ids,
        )
    }

    // -------------------------------------------------------------------------------------
    // Authoring gateway: the dev APK pulls the same workspace from `apps/dev-server` instead
    // of the packaged copy, so schema work never needs an APK rebuild.
    // -------------------------------------------------------------------------------------

    private fun gatewayBundleJson(): String {
        val blob = javaClass.getResourceAsStream("/workspaces/owner_pos.apxw")!!.use { it.readBytes() }
        return WorkspaceCipher.decrypt(blob, WorkspaceCipher.keyFrom(GATEWAY_FIXTURE_KEY))
            .toString(Charsets.UTF_8)
    }

    @Test
    fun gatewayBundleDecryptsOnDevice() {
        val bundle = WorkspaceBundleCodec.decodeAny(gatewayBundleJson())

        assertEquals("owner_pos", bundle.id)
        assertEquals(listOf("owner_pos", "owner_inventory", "owner_sales"), bundle.cardNames)
        assertEquals(3, bundle.collections.size)
        assertEquals("APEX Owner", bundle.title)
    }

    @Test
    fun shareLinkNormalisesDirectoriesDocumentsAndScannedText() {
        val base = "http://192.168.1.20:3000/api/workspaces/owner-pos"
        assertEquals("$base/index.json", WorkspaceShareLink.resolve(base))
        assertEquals("$base/index.json", WorkspaceShareLink.resolve("  $base/  "))
        assertEquals("$base/workspace.bin", WorkspaceShareLink.resolve("$base/workspace.bin"))
        // A zip and an arbitrary `.bin` name the archive itself; appending `/index.json` would
        // turn a downloadable bundle into a 404.
        assertEquals("$base/workspace.zip", WorkspaceShareLink.resolve("$base/workspace.zip"))
        assertEquals("$base/owner-pos.bin", WorkspaceShareLink.resolve("$base/owner-pos.bin"))
        assertEquals("$base/share", WorkspaceShareLink.resolve("$base/share"))
        assertEquals(
            "https://gateway.example/workspaces/owner-pos/index.json",
            WorkspaceShareLink.resolve("scanned: https://gateway.example/workspaces/owner-pos.")
        )
        assertNull(WorkspaceShareLink.resolve("not a link"))
    }

    @Test
    fun qrResolverClassifiesEveryCodeShape() {
        assertEquals(
            QrTarget.Pairing::class,
            WorkspaceQrResolver.resolve(
                """{"desktop_host":"apex-desktop","tenant_id":"owner_pos","lan_url":"http://192.168.1.20:8080"}"""
            )::class
        )
        assertEquals(
            QrTarget.WorkspaceKey::class,
            WorkspaceQrResolver.resolve("wskey_2feb49aaa9522ddc9dc25f93724f55fb")::class
        )
        val bin = WorkspaceQrResolver.resolve("https://gw.example/api/workspaces/owner-pos/workspace.bin")
        assertTrue(bin is QrTarget.Url && bin.kind == QrTarget.Kind.BIN)
        val zip = WorkspaceQrResolver.resolve("https://gw.example/api/workspaces/owner-pos/workspace.zip")
        assertTrue(zip is QrTarget.Url && zip.kind == QrTarget.Kind.ZIP)
        val json = WorkspaceQrResolver.resolve("https://gw.example/api/workspaces/owner-pos/index.json")
        assertTrue(json is QrTarget.Url && json.kind == QrTarget.Kind.JSON)
        // A bare directory is still a workspace address: the importer appends `index.json`.
        val gateway = WorkspaceQrResolver.resolve("https://gw.example/api/workspaces/owner-pos")
        assertTrue(gateway is QrTarget.Url && gateway.url.endsWith("/index.json"))
        assertEquals(QrTarget.Kind.GATEWAY, (gateway as QrTarget.Url).kind)
        val peer = WorkspaceQrResolver.resolve(
            """{"proto":"apex-p2p/1","url":"http://192.168.43.1:8089/share/workspace.bin","sha256":"abc","workspaceId":"acme_pos","title":"Acme POS","version":"v1.0.0","ssid":"AndroidShare","psk":"secret"}"""
        )
        assertTrue(peer is QrTarget.PeerShare)
        val share = peer as QrTarget.PeerShare
        assertEquals("acme_pos", share.qr.workspaceId)
        assertEquals("AndroidShare", share.qr.ssid)
        assertTrue(WorkspaceQrResolver.resolve("hello world") is QrTarget.Unknown)
        assertTrue(WorkspaceQrResolver.resolve("   ") is QrTarget.Unknown)
    }

    @Test
    fun workspaceVersionParsesStructuredAndLegacyForms() {
        val structured = Json.parseToJsonElement("""{"major":1,"minor":7,"patch":3}""")
        assertEquals(WorkspaceVersion(1, 7, 3), WorkspaceVersion.parse(structured))
        assertEquals("v1.7.3", WorkspaceVersion.parse(structured)!!.label())
        assertEquals(WorkspaceVersion(1, 7, 0), WorkspaceVersion.parseText("1.7"))
        assertEquals(WorkspaceVersion(1, 6, 3), WorkspaceVersion.parseText("v1.6.3"))
        assertEquals(WorkspaceVersion(2, 0, 0), WorkspaceVersion.parseText("2"))
        assertNull(WorkspaceVersion.parseText(""))
        assertNull(WorkspaceVersion.parseText("draft"))
        assertNull(WorkspaceVersion.parse(Json.parseToJsonElement("{}")))

        val manifest = Json.parseToJsonElement("""{"schemaVersion":"1.4"}""").jsonObject
        assertEquals("v1.4.0", manifest.workspaceVersionLabel())
        assertEquals(
            "v2.0.1",
            Json.parseToJsonElement("""{"version":{"major":2,"minor":0,"patch":1},"schemaVersion":"1.4"}""")
                .jsonObject.workspaceVersionLabel()
        )
        assertEquals("v1.0.0", Json.parseToJsonElement("{}").jsonObject.workspaceVersionLabel())
        assertTrue(WorkspaceVersion(1, 7, 0) > WorkspaceVersion(1, 6, 9))
        assertTrue(WorkspaceVersion(2, 0, 0) > WorkspaceVersion(1, 99, 99))
    }

    @Test
    fun zipImportUnpacksAWrappingFolderAndRefusesAnEncryptedBlob() {
        val filesDir = tempDir()
        val zip = ByteArrayOutputStream().also { out ->
            ZipOutputStream(out).use { entries ->
                fun put(name: String, body: String) {
                    entries.putNextEntry(ZipEntry(name))
                    entries.write(body.toByteArray())
                    entries.closeEntry()
                }
                put(
                    "owner_pos/workspace.json",
                    """{"format":"apex.workspace/1","id":"owner_pos","title":"APEX Owner",
                        "version":{"major":3,"minor":1,"patch":0},"hub":"card.json",
                        "collections":{"dir":"collections","files":[]},
                        "cards":{"dir":"tools","order":["home"]}}"""
                )
                put("owner_pos/card.json", """{"card":{"type":"container","items":[]}}""")
                put("owner_pos/tools/home.json", """{"type":"container","items":[]}""")
                put("owner_pos/icons/logo.png", "not json")
            }
        }.toByteArray()

        val outcome = DevWorkspaceImport.importZip("", zip, filesDir)
        assertTrue(outcome.message, outcome.ok)
        assertEquals("owner_pos", outcome.id)
        val imported = WorkspaceRepository.importedBundle("owner_pos", filesDir)
        assertNotNull(imported)
        assertEquals("v3.1.0", imported!!.versionLabel)
        assertEquals(listOf("home"), imported.cardNames)

        val encrypted = WorkspaceCipher.encrypt("{}".toByteArray(), key)
        val refused = DevWorkspaceImport.importFromBytes("", encrypted, filesDir)
        assertTrue(!refused.ok)
        assertTrue(refused.message, refused.message.contains("workspace update"))
    }

    @Test
    fun devImport_shareLinkFetchesTheBundleAndFollowsAShareDocument() {
        val bundleJson = gatewayBundleJson()
        val server = com.sun.net.httpserver.HttpServer.create(java.net.InetSocketAddress("127.0.0.1", 0), 0)
        val origin = "http://127.0.0.1:${server.address.port}"
        server.createContext("/api/workspaces/owner-pos/index.json") { exchange ->
            val body = bundleJson.toByteArray()
            exchange.responseHeaders.add("Content-Type", "application/json")
            exchange.sendResponseHeaders(200, body.size.toLong())
            exchange.responseBody.use { it.write(body) }
        }
        server.createContext("/api/workspaces/owner-pos/share") { exchange ->
            val body = """{"url":"$origin/api/workspaces/owner-pos/index.json"}""".toByteArray()
            exchange.responseHeaders.add("Content-Type", "application/json")
            exchange.sendResponseHeaders(200, body.size.toLong())
            exchange.responseBody.use { it.write(body) }
        }
        server.start()
        try {
            val filesDir = tempDir()
            val direct = DevWorkspaceImport.importShareLink("$origin/api/workspaces/owner-pos/index.json", filesDir)
            assertTrue(direct.message, direct.ok)
            assertEquals("owner_pos", direct.id)
            assertEquals(
                listOf("owner_pos", "owner_inventory", "owner_sales"),
                WorkspaceRepository.importedBundle("owner_pos", filesDir)?.cardNames
            )

            val followed = DevWorkspaceImport.importShareLink("$origin/api/workspaces/owner-pos/share", filesDir)
            assertTrue(followed.message, followed.ok)
            assertEquals("owner_pos", followed.id)

            val junk = DevWorkspaceImport.importShareLink("definitely not a url", filesDir)
            assertTrue(!junk.ok)
        } finally {
            server.stop(0)
        }
    }

    private companion object {
        /** Fixture-only passphrase; the fixture is generated by `apps/dev-server` (see docs/workspaces.md). */
        const val GATEWAY_FIXTURE_KEY = "apex-dev-gateway-fixture"
    }
}
