import React,{memo} from 'react';
import {BaseEdge,getSmoothStepPath,Position,type Edge,type EdgeProps} from '@xyflow/react';

// data: routing from the draft (crossColumns, offset) plus the board's moving-signal flag.
type SignalEdge=Edge<{crossColumns?:boolean;offset?:number;moving?:boolean},'signal'>;

const FlowEdge = memo(function FlowEdge({id,sourceX,sourceY,targetX,targetY,sourcePosition,targetPosition,data,style,markerEnd,markerStart,label,labelStyle,labelBgStyle,labelBgPadding,labelBgBorderRadius,interactionWidth}:EdgeProps<SignalEdge>) {
 let [path,labelX,labelY]=getSmoothStepPath({sourceX,sourceY,targetX,targetY,sourcePosition,targetPosition,borderRadius:7,offset:18});
 // Long connections use the space between rows so intervening components stay readable.
 if(data?.crossColumns && Math.abs(targetX-sourceX)>300 && (targetX>sourceX)===(sourcePosition===Position.Right)){
  const sign=targetX>sourceX?1:-1;
  const x1=sourceX+sign*data.offset,x2=targetX-sign*data.offset;
  const lane=sourceY+(targetY>=sourceY?1:-1)*(56+data.offset/2);
  path=`M ${sourceX} ${sourceY} H ${x1} V ${lane} H ${x2} V ${targetY} H ${targetX}`;
  labelX=(x1+x2)/2;labelY=lane;
 }
 return <>
  <BaseEdge id={id} path={path} labelX={labelX} labelY={labelY} label={label} labelStyle={labelStyle} labelBgStyle={labelBgStyle} labelBgPadding={labelBgPadding} labelBgBorderRadius={labelBgBorderRadius} style={style} markerStart={markerStart} markerEnd={markerEnd} interactionWidth={interactionWidth}/>
  {data?.moving&&<g className="rf-flow-signal" aria-hidden="true" pointerEvents="none"><circle r="8" className="rf-signal-halo"><animateMotion path={path} dur="1.8s" repeatCount="indefinite" calcMode="linear"/></circle><circle r="3.5" className="rf-signal-dot"><animateMotion path={path} dur="1.8s" repeatCount="indefinite" calcMode="linear"/></circle></g>}
 </>;
});
export const edgeTypes={signal:FlowEdge};
