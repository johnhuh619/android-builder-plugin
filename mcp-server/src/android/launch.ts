export function buildLaunchAppArgs(deviceId: string, packageName: string, activity?: string): string[] {
  if (activity) {
    const component = activity.includes('/') ? activity : `${packageName}/${activity}`;
    return ['-s', deviceId, 'shell', 'am', 'start', '-W', '-n', component];
  }

  return [
    '-s',
    deviceId,
    'shell',
    'monkey',
    '--pct-syskeys',
    '0',
    '-p',
    packageName,
    '-c',
    'android.intent.category.LAUNCHER',
    '1'
  ];
}
