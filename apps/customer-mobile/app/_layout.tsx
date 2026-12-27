import React, { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { colors } from '../src/theme/colors';
import { useAuthStore } from '../src/store/useAuthStore';

export default function RootLayout() {
  const initAuth = useAuthStore((state) => state.initAuth);

  useEffect(() => {
    initAuth();
  }, [initAuth]);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="checkout"
          options={{
            headerShown: true,
            title: 'Checkout (COD)',
            headerTintColor: colors.text,
            headerStyle: { backgroundColor: colors.surface },
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="addresses/index"
          options={{
            headerShown: true,
            title: 'Delivery Addresses',
            headerTintColor: colors.text,
            headerStyle: { backgroundColor: colors.surface },
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="order/[id]"
          options={{
            headerShown: true,
            title: 'Live Order Tracking',
            headerTintColor: colors.text,
            headerStyle: { backgroundColor: colors.surface },
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="order/confirmation"
          options={{
            headerShown: false,
            title: 'Order Confirmed',
          }}
        />
        <Stack.Screen
          name="(auth)/login"
          options={{
            presentation: 'modal',
            headerShown: true,
            title: 'Verify Email Address',
            headerTintColor: colors.text,
            headerStyle: { backgroundColor: colors.surface },
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="complete-profile"
          options={{
            headerShown: true,
            title: 'Complete Your Profile',
            headerTintColor: colors.text,
            headerStyle: { backgroundColor: colors.surface },
            headerShadowVisible: false,
          }}
        />
      </Stack>
    </SafeAreaProvider>
  );
}

