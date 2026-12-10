import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { NFC_SOURCE, getNfcSourceLabel } from './NfcSource';

export default function NfcSourceSelector({ source, onChange }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {Object.values(NFC_SOURCE).map(item => (
        <TouchableOpacity
          key={item}
          onPress={() => onChange(item)}
          style={{
            flex: 1,
            padding: 12,
            borderWidth: 1,
            borderRadius: 8,
            borderColor: source === item ? '#39FF14' : '#1A2E45',
          }}>
          <Text style={{
            color: source === item ? '#39FF14' : '#7FA8CC',
            textAlign: 'center',
          }}>
            {getNfcSourceLabel(item)}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}
