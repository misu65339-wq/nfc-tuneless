package com.nfctuneless

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class Bc832BondModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var pendingPromise: Promise? = null
    private var targetAddress: String? = null
    private var receiverRegistered = false

    private val timeoutRunnable = Runnable {
        finish(false, "Timeout pairing BC832")
    }

    private val bondReceiver = object : BroadcastReceiver() {
        @SuppressLint("MissingPermission")
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            val device = bluetoothDevice(intent) ?: return
            if (device.address != targetAddress) return

            when (action) {
                BluetoothDevice.ACTION_PAIRING_REQUEST -> {
                    val variant = intent.getIntExtra(
                        BluetoothDevice.EXTRA_PAIRING_VARIANT, -1
                    )
                    if (variant == BluetoothDevice.PAIRING_VARIANT_PIN ||
                        variant == BC832_PAIRING_VARIANT_PASSKEY
                    ) {
                        try {
                            device.javaClass.getMethod(
                                "setPin", ByteArray::class.java
                            ).invoke(device, BC832_PIN.toByteArray(Charsets.US_ASCII))
                        } catch (e: Exception) {
                            finish(false, "PIN BC832: ${e.message}")
                        }
                    }
                }

                BluetoothDevice.ACTION_BOND_STATE_CHANGED -> {
                    val state = intent.getIntExtra(
                        BluetoothDevice.EXTRA_BOND_STATE,
                        BluetoothDevice.ERROR
                    )
                    val previous = intent.getIntExtra(
                        BluetoothDevice.EXTRA_PREVIOUS_BOND_STATE,
                        BluetoothDevice.ERROR
                    )
                    when {
                        state == BluetoothDevice.BOND_BONDED -> finish(true, null)
                        state == BluetoothDevice.BOND_NONE &&
                            previous == BluetoothDevice.BOND_BONDING ->
                            finish(false, "Pairing BC832 esuat")
                    }
                }
            }
        }
    }

    override fun getName() = "Bc832BondModule"

    @SuppressLint("MissingPermission")
    @ReactMethod
    fun bond(address: String, promise: Promise) {
        if (pendingPromise != null) {
            promise.reject("BC832_BOND_BUSY", "Pairing BC832 deja in curs")
            return
        }
        if (!BluetoothAdapter.checkBluetoothAddress(address)) {
            promise.reject("BC832_ADDRESS", "Adresa Bluetooth invalida")
            return
        }

        val adapter = BluetoothAdapter.getDefaultAdapter()
        if (adapter == null) {
            promise.reject("BC832_BLUETOOTH", "Bluetooth indisponibil")
            return
        }

        pendingPromise = promise
        targetAddress = address

        mainHandler.post {
            try {
                val device = adapter.getRemoteDevice(address)
                if (device.bondState == BluetoothDevice.BOND_BONDED) {
                    finish(true, null)
                    return@post
                }

                val filter = IntentFilter().apply {
                    addAction(BluetoothDevice.ACTION_PAIRING_REQUEST)
                    addAction(BluetoothDevice.ACTION_BOND_STATE_CHANGED)
                    priority = IntentFilter.SYSTEM_HIGH_PRIORITY
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    reactContext.registerReceiver(
                        bondReceiver, filter, Context.RECEIVER_EXPORTED
                    )
                } else {
                    @Suppress("DEPRECATION")
                    reactContext.registerReceiver(bondReceiver, filter)
                }
                receiverRegistered = true
                mainHandler.postDelayed(timeoutRunnable, 45000)

                if (device.bondState != BluetoothDevice.BOND_BONDING &&
                    !device.createBond()
                ) {
                    finish(false, "Android nu a putut porni pairing-ul")
                }
            } catch (e: Exception) {
                finish(false, e.message ?: e.toString())
            }
        }
    }

    private fun bluetoothDevice(intent: Intent): BluetoothDevice? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(
                BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java
            )
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
        }
    }

    private fun finish(success: Boolean, error: String?) {
        mainHandler.removeCallbacks(timeoutRunnable)
        if (receiverRegistered) {
            try {
                reactContext.unregisterReceiver(bondReceiver)
            } catch (_: Exception) {}
            receiverRegistered = false
        }

        val promise = pendingPromise
        pendingPromise = null
        targetAddress = null
        if (success) promise?.resolve(true)
        else promise?.reject("BC832_BOND", error ?: "Pairing BC832 esuat")
    }

    override fun invalidate() {
        mainHandler.post { finish(false, "Modul Bluetooth inchis") }
        super.invalidate()
    }

    companion object {
        private const val BC832_PIN = "120882"
        private const val BC832_PAIRING_VARIANT_PASSKEY = 1
    }
}
