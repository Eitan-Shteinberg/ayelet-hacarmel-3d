import {afterEach,expect,it} from 'vitest';
import {useDrone} from './drone';
import {useAppStore} from './useAppStore';

const flight=useDrone.getState;
afterEach(()=>flight().exit());
it('doubles/halves the selected rate to representability, independently of boost, brake, or home',()=>{
  flight().enter();flight().adjustSpeed(-1);expect(flight().speedMultiplier).toBe(1);
  for(let i=0;i<1023;i++)flight().adjustSpeed(1);
  expect(flight().speedMultiplier).toBe(2**1023);flight().adjustSpeed(1);expect(flight().speedMultiplier).toBe(2**1023);
  flight().adjustSpeed(-1);flight().setInput('keys',{boost:true});flight().brake();flight().home();flight().setPaused(true);
  expect(flight().speedMultiplier).toBe(2**1022);flight().resetSpeed();expect(flight().speedMultiplier).toBe(1);
  flight().adjustSpeed(1);flight().exit();flight().enter();expect(flight().speedMultiplier).toBe(1);
});
it('combines inputs without crossing sources, bounds look and releases all commands on brake, pause, home and exit',()=>{
  flight().enter(); flight().setInput('keys',{forward:.5,boost:true});flight().setInput('move',{right:1,forward:.9});
  flight().setInput('look',{turn:-.5,lift:.75});expect(flight().axes).toEqual({forward:1,right:1,lift:.75,turn:-.5,boost:true});
  flight().setInput('move',{});expect(flight().axes).toEqual({forward:.5,right:0,lift:.75,turn:-.5,boost:true});
  flight().addLook(.3,-.4);expect(flight().consumeLook()).toEqual({yaw:.3,pitch:-.4});expect(flight().consumeLook()).toEqual({yaw:0,pitch:0});
  flight().brake();expect(flight().axes.forward).toBe(0);expect(flight().brakeSeq).toBe(1);
  flight().setPaused(true);flight().setInput('look',{lift:1});expect(flight().axes.lift).toBe(0);
  flight().setPaused(false);flight().addLook(.6,.5);flight().home();expect(flight().homeSeq).toBe(1);
  expect(flight().consumeLook()).toEqual({yaw:0,pitch:0});
  flight().exit();flight().setInput('keys',{boost:true});expect(flight().axes.boost).toBe(false);
});
it('never changes the normal session or share URL when flying and starting again',()=>{
  const before=useAppStore.getState(),url=location.href;
  expect(flight().active).toBe(false);
  flight().enter();flight().setTelemetry({status:'flying',height:25,speed:8,heading:80,distance:11});flight().exit();
  expect(useAppStore.getState()).toBe(before);expect(location.href).toBe(url);
  flight().enter();expect(flight().telemetry.status).toBe('loading');expect(flight().axes.forward).toBe(0);
});
