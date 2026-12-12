import NfcSourceSelector from './NfcSourceSelector';
import React, { useState, useRef, useEffect } from 'react';
import {
  scanBC832,
  connectBC832,
  disconnectBC832,
  readBC832Status,
  monitorBC832Events,
  monitorBC832Disconnection,
  getBC832BluetoothState,
  negotiateBC832Mtu,
  verifyBC832Gatt,
  stopBC832Session,
  finishBC832Session,
} from './BC832Ble';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
} from 'react-native';

export default function BC832Diagnostic({ onClose, onConnectionChange, onReaderStatusChange, nfcSource, onNfcSourceChange, onDeviceReady, onEvent }) {
  const [connection, setConnection] = useState('Deconectat');
  const [readerStatus, setReaderStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const deviceRef = useRef(null);
  const eventRef = useRef(null);
  const disconnectRef = useRef(null);
  const retryRef = useRef(0);

  useEffect(() => {
    if (onConnectionChange) {
      onConnectionChange(connection);
    }
  }, [connection, onConnectionChange]);


  useEffect(() => {
    if (onReaderStatusChange) {
      onReaderStatusChange(readerStatus);
    }
  }, [readerStatus, onReaderStatusChange]);

  

  function clearSubscriptions() {

    if (eventRef.current) {
      eventRef.current.remove();
      eventRef.current = null;
    }

    if (disconnectRef.current) {
      disconnectRef.current.remove();
      disconnectRef.current = null;
    }
  }


  async function handleConnect() {
    if (busy || deviceRef.current) return;

    setBusy(true);
    setError('');
    setConnection('Se cauta BC832...');

    try {
      const found = await scanBC832();

      setConnection('Se conecteaza...');
      const device = await connectBC832(found.id);
      deviceRef.current = device;

      await verifyBC832Gatt(device);

      setConnection('Verificare autentificare...');

      const status = await readBC832Status(device);
      setReaderStatus(status);

      eventRef.current = monitorBC832Events(
        device,
        status => { setReaderStatus(status); if (onEvent) onEvent(status.code); },
        e => setError(e.message || String(e))
      );

      disconnectRef.current = monitorBC832Disconnection(
        device.id,
        () => {
          clearSubscriptions();
          deviceRef.current = null;
          setReaderStatus(null);
          setConnection('Conexiune pierduta');

          if (retryRef.current < 3) {
            retryRef.current += 1;
            setError('Reconectare ' + retryRef.current + '/3...');
            setTimeout(() => {
              if (!deviceRef.current && !busy) handleConnect();
            }, 1500);
          } else {
            setError('BC832 nu raspunde. Apasa Conecteaza.');
          }
        }
      );

      if (onDeviceReady) onDeviceReady(device);

      retryRef.current = 0;
      setConnection('Conectat');
      

    } catch (e) {
      clearSubscriptions();
      if (deviceRef.current) {
        try {
          await disconnectBC832(deviceRef.current.id);
        } catch (_) {}
      }

      deviceRef.current = null;
      setReaderStatus(null);
      const message = e.message || String(e);

      setConnection(
        message === 'BC832 nu a fost detectat'
          ? 'BC832 nedetectat'
          : 'Eroare conectare'
      );

      setError(message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    if (busy) return;

    setBusy(true);

    try {
      if (deviceRef.current) {
        try {
          await finishBC832Session(deviceRef.current);
        } catch (_) {
          try {
            await stopBC832Session(deviceRef.current);
          } catch (__) {}
        }
      }
      clearSubscriptions();
      if (deviceRef.current) {
        await disconnectBC832(deviceRef.current.id);
      }

      deviceRef.current = null;
      setReaderStatus(null);
      setConnection('Deconectat');
      setError('');
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={styles.root}>
      <NfcSourceSelector source={nfcSource} onChange={onNfcSourceChange} />
      <TouchableOpacity onPress={onClose}>
        <Text style={styles.back}>← ÎNAPOI</Text>
      </TouchableOpacity>

      <Text style={styles.title}>BC832 — BLUETOOTH</Text>
      <Text style={styles.subtitle}>
        ST25R3916B MINI V2
      </Text>


      <View style={{
        marginTop: 24,
        padding: 16,
        borderWidth: 1,
        borderColor: '#1A2E45',
        borderRadius: 10,
        backgroundColor: '#080F18'
      }}>
        <Text style={{color:'#7FA8CC'}}>
          CONEXIUNE BC832
        </Text>

        <Text style={{
          color: connection === 'Conectat'
            ? '#39FF14' : '#7FA8CC',
          fontSize: 18,
          marginTop: 8
        }}>
          {connection}
        </Text>

        <Text style={{color:'#7FA8CC',marginTop:20}}>
          STARE CITITOR NFC
        </Text>

        <Text style={{color:'#E2EEF9',marginTop:8}}>
          {readerStatus
            ? readerStatus.hex + ' - ' + readerStatus.description
            : 'Indisponibil'}
        </Text>
      </View>

      <TouchableOpacity
        onPress={handleConnect}
        disabled={busy || connection === 'Conectat'}
        style={{
          marginTop: 20,
          padding: 16,
          borderWidth: 1,
          borderColor: '#A855F7',
          borderRadius: 8,
          alignItems: 'center',
          opacity: busy || connection === 'Conectat' ? 0.4 : 1
        }}>
        <Text style={{color:'#A855F7',fontWeight:'bold'}}>
          CONECTEAZĂ BC832
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        onPress={handleDisconnect}
        disabled={busy || connection !== 'Conectat'}
        style={{
          marginTop: 12,
          padding: 16,
          borderWidth: 1,
          borderColor: '#FF2D78',
          borderRadius: 8,
          alignItems: 'center',
          opacity: busy || connection !== 'Conectat' ? 0.4 : 1
        }}>
        <Text style={{color:'#FF2D78',fontWeight:'bold'}}>
          DECONECTEAZĂ
        </Text>
      </TouchableOpacity>

      {error ? (
        <Text style={{color:'#FF2D78',marginTop:16}}>
          {error}
        </Text>
      ) : null}

    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#03060A',
    padding: 18,
  },
  back: {
    color: '#7FA8CC',
    fontSize: 13,
    marginBottom: 24,
  },
  title: {
    color: '#A855F7',
    fontSize: 22,
    fontWeight: 'bold',
  },
  subtitle: {
    color: '#7FA8CC',
    fontSize: 13,
    marginTop: 8,
  },
});
