package com.chandellesoftworks.magpie;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/**
 * Where the browser lands after OneDrive sign-in. Some browsers open the address inside their own
 * task, which would start a second Magpie there, so this hands it to the one already open.
 */
public class SignInActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        startActivity(new Intent(Intent.ACTION_VIEW, getIntent().getData(), this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        finish();
    }
}
