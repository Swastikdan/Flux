package expo.modules.fluxmedia

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document

/** Query one SAF directory on the Expo module worker using one cursor for names and metadata. */
internal fun listLibraryDocuments(resolver: ContentResolver, tree: Uri): List<Map<String, Any>> {
  val parentId = if (tree.pathSegments.getOrNull(2) == "document") {
    DocumentsContract.getDocumentId(tree)
  } else {
    DocumentsContract.getTreeDocumentId(tree)
  }
  val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId)
  val columns = arrayOf(
    Document.COLUMN_DOCUMENT_ID,
    Document.COLUMN_DISPLAY_NAME,
    Document.COLUMN_MIME_TYPE,
    Document.COLUMN_SIZE,
    Document.COLUMN_LAST_MODIFIED,
  )
  return resolver.query(children, columns, null, null, null)?.use { cursor ->
    check(!cursor.extras.getBoolean(DocumentsContract.EXTRA_LOADING)) { "The folder is still loading." }
    check(cursor.extras.getString(DocumentsContract.EXTRA_ERROR).isNullOrBlank()) { "The folder is unavailable." }
    val id = cursor.getColumnIndexOrThrow(Document.COLUMN_DOCUMENT_ID)
    val name = cursor.getColumnIndex(Document.COLUMN_DISPLAY_NAME)
    val mime = cursor.getColumnIndexOrThrow(Document.COLUMN_MIME_TYPE)
    val size = cursor.getColumnIndex(Document.COLUMN_SIZE)
    val modified = cursor.getColumnIndex(Document.COLUMN_LAST_MODIFIED)
    buildList {
      while (cursor.moveToNext()) {
        val documentId = cursor.getString(id)
        add(mapOf(
          "uri" to DocumentsContract.buildDocumentUriUsingTree(tree, documentId).toString(),
          "name" to (if (name >= 0) cursor.getString(name) ?: "" else ""),
          "directory" to (cursor.getString(mime) == Document.MIME_TYPE_DIR),
          "size" to (if (size >= 0) cursor.getLong(size).coerceAtLeast(0) else 0L),
          "modified" to (if (modified >= 0) cursor.getLong(modified).coerceAtLeast(0) else 0L),
        ))
      }
    }
  } ?: error("The folder is unavailable.")
}
