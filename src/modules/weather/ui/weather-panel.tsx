'use client';
import { CloudSun, RefreshCw } from 'lucide-react';
import { useEffect } from 'react';
import { cities, type City, type Weather } from '@/modules/weather';
import { describeWeatherCode } from '@/modules/weather/domain/weather-code';
import { useSharedWeather } from './shared-weather';

export function WeatherPanel({ onChange }: { onChange?: (weather: Weather | undefined) => void }) {
  const { city, weather, ready, loading, savingCity, error, changeCity, refresh } = useSharedWeather();
  useEffect(() => { onChange?.(weather); }, [weather, onChange]);
  const example = weather?.source === 'example' || weather?.example;
  const action = error ? '重试' : example ? '使用示例天气' : '刷新天气';
  return <section className="ww-weather" aria-label="今日天气">
    <div className="ww-weather-line">
      <CloudSun size={24} strokeWidth={1.5}/>
      <select aria-label="选择城市" value={city} disabled={!ready && !error}
        onChange={event => { void changeCity(event.target.value as City).catch(() => undefined); }}>
        {Object.keys(cities).map(item => <option key={item}>{item}</option>)}
      </select>
      {weather && <strong>体感温度：{weather.apparentTemperature}°C</strong>}
      {(loading || savingCity) && <span role="status">{savingCity ? '正在保存城市…' : '正在获取天气…'}</span>}
      <button type="button" disabled={loading || savingCity} aria-label={action} title={action} onClick={() => void refresh()}>
        {error ? '重试' : <RefreshCw size={15}/>}
      </button>
    </div>
    {error && <p role="alert">{error}</p>}
    {weather && <div className="ww-weather-meta">
      <span>{example ? '示例天气 · ' : ''}{weather.city} {describeWeatherCode(weather.weatherCode)}</span>
      <span>当前气温：{weather.temperature}°C</span>
      <span>当天温度范围：{weather.temperatureMin ?? '--'}°C ~ {weather.temperatureMax ?? '--'}°C</span>
      {!example && <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>}
    </div>}
  </section>;
}
