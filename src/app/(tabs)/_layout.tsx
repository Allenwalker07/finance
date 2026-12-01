import { NativeTabs } from "expo-router/unstable-native-tabs";
import { View } from "react-native";

import { useTheme } from "../../design/ThemeProvider";
import { useTabSwipe } from "../../features/nav/useTabSwipe";

export default function TabLayout() {
  const { colors } = useTheme();
  const swipe = useTabSwipe();
  return (
    <View style={{ flex: 1 }} {...swipe}>
      <NativeTabs tintColor={colors.accent}>
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            sf={{ default: "house", selected: "house.fill" }}
            md="home"
          />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="activity">
          <NativeTabs.Trigger.Label>Activity</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            sf={{
              default: "list.bullet.rectangle",
              selected: "list.bullet.rectangle.fill",
            }}
            md="list"
          />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="reports">
          <NativeTabs.Trigger.Label>Reports</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            sf={{ default: "chart.bar", selected: "chart.bar.fill" }}
            md="bar_chart"
          />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="plan">
          <NativeTabs.Trigger.Label>Plan</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            sf={{ default: "target", selected: "target" }}
            md="target"
          />
        </NativeTabs.Trigger>
      </NativeTabs>
    </View>
  );
}
