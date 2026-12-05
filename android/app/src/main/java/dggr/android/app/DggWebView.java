package dggr.android.app;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.Context;
import android.os.Build;
import android.os.Bundle;
import android.util.AttributeSet;
import android.view.ContentInfo;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputConnectionWrapper;
import android.view.inputmethod.InputContentInfo;

import com.getcapacitor.CapacitorWebView;

/**
 * Capacitor's web view, plus images and videos from the keyboard for "Upload
 * pasted images and videos" (DggNativePlugin.setPasteUpload).
 *
 * Android tells the keyboard which content a field takes through
 * EditorInfo.contentMimeTypes, and only its own text fields fill that in from
 * setOnReceiveContentListener. The web view's input connection comes from
 * Chromium, so it's done here: while DGGr accepts images (a receive-content
 * listener is set), the keyboard is told so, and what it commits goes to that
 * listener. Without one, nothing changes and the keyboard keeps saying the app
 * doesn't take images. Used through res/layout/capacitor_bridge_layout_main.xml,
 * which replaces Capacitor's layout of the same name.
 */
public class DggWebView extends CapacitorWebView {
    public DggWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    @Override
    public InputConnection onCreateInputConnection(EditorInfo outAttrs) {
        InputConnection ic = super.onCreateInputConnection(outAttrs);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || ic == null) return ic;
        String[] types = getReceiveContentMimeTypes();
        if (types == null) return ic;
        outAttrs.contentMimeTypes = types;
        return new InputConnectionWrapper(ic, false) {
            @Override
            public boolean commitContent(InputContentInfo info, int flags, Bundle opts) {
                android.util.Log.i("DGGr", "keyboard content: " + info.getDescription().getMimeTypeCount() + " type(s), first " + info.getDescription().getMimeType(0));
                if (getReceiveContentMimeTypes() == null) return false;
                boolean granted = false;
                if ((flags & InputConnection.INPUT_CONTENT_GRANT_READ_URI_PERMISSION) != 0) {
                    try {
                        info.requestPermission();
                        granted = true;
                    } catch (Exception e) {
                        android.util.Log.w("DGGr", "keyboard content: no permission", e);
                        return false;
                    }
                }
                try {
                    ClipDescription description = info.getDescription();
                    ClipData clip = new ClipData(description, new ClipData.Item(info.getContentUri()));
                    ContentInfo payload = new ContentInfo.Builder(clip, ContentInfo.SOURCE_INPUT_METHOD)
                            .setLinkUri(info.getLinkUri())
                            .setExtras(opts)
                            .build();
                    // The listener reads the file before returning, so the permission can end after.
                    performReceiveContent(payload);
                    return true;
                } finally {
                    if (granted) info.releasePermission();
                }
            }
        };
    }
}
