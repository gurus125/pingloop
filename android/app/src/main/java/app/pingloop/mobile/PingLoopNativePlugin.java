package app.pingloop.mobile;

import android.os.Build;
import android.view.WindowManager;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Small native helpers for the PingLoop shell:
 *  - app lock: fingerprint / face, falling back to the device PIN, pattern or password
 *  - secure screen: hide the app's content in Recents and block screenshots while the lock is on
 *  - pushConfigured: whether this build includes a Firebase project (google-services.json)
 */
@CapacitorPlugin(name = "PingLoopNative")
public class PingLoopNativePlugin extends Plugin {

    private int allowedAuthenticators() {
        // BIOMETRIC_STRONG | DEVICE_CREDENTIAL is only supported from Android 11 (API 30).
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            ? BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL
            : BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
    }

    @PluginMethod
    public void biometricStatus(PluginCall call) {
        int status = BiometricManager.from(getContext()).canAuthenticate(allowedAuthenticators());
        JSObject ret = new JSObject();
        ret.put("available", status == BiometricManager.BIOMETRIC_SUCCESS);
        String reason;
        switch (status) {
            case BiometricManager.BIOMETRIC_SUCCESS: reason = "ok"; break;
            case BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED: reason = "none_enrolled"; break;
            case BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE: reason = "no_hardware"; break;
            case BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE: reason = "unavailable"; break;
            case BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED: reason = "security_update_required"; break;
            default: reason = "unsupported";
        }
        ret.put("reason", reason);
        call.resolve(ret);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        final FragmentActivity activity = getActivity();
        if (activity == null) {
            call.reject("No activity", "no_activity");
            return;
        }
        final String title = call.getString("title", "Unlock PingLoop");
        final String subtitle = call.getString("subtitle", null);
        activity.runOnUiThread(() -> {
            BiometricPrompt prompt = new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    call.resolve(ret);
                }

                @Override
                public void onAuthenticationError(int errorCode, CharSequence errString) {
                    call.reject(String.valueOf(errString), String.valueOf(errorCode));
                }
                // onAuthenticationFailed: one bad attempt; the prompt stays open for another try.
            });
            BiometricPrompt.PromptInfo.Builder info = new BiometricPrompt.PromptInfo.Builder()
                .setTitle(title)
                .setAllowedAuthenticators(allowedAuthenticators()); // no negative button with DEVICE_CREDENTIAL
            if (subtitle != null) info.setSubtitle(subtitle);
            prompt.authenticate(info.build());
        });
    }

    @PluginMethod
    public void setSecureScreen(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getActivity().runOnUiThread(() -> {
            if (enabled) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            call.resolve();
        });
    }

    @PluginMethod
    public void pushConfigured(PluginCall call) {
        // The google-services Gradle plugin generates this resource only when google-services.json is present.
        int id = getContext().getResources().getIdentifier("google_app_id", "string", getContext().getPackageName());
        JSObject ret = new JSObject();
        ret.put("configured", id != 0);
        call.resolve(ret);
    }
}
